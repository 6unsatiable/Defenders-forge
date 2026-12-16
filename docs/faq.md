# FAQ

Short answers, each pointing to the page with the full story. Something broken? Go to [Troubleshooting](troubleshooting.md), which walks through symptoms step by step. Unfamiliar word? See the [glossary](glossary.md).

## About the project

### What is Defender's Forge?

A mod tool for Dungeon Defenders (the first game): a web editor that runs on your PC (items, saves, missions, waves, maps, mods, the Workshop and a Play page for hosting and joining) and an in-game loader that runs Lua mods. How the parts fit together is in [Architecture](architecture.md).

### Does this crack or unlock the game?

No. You need your own legitimate copy. The tool changes game data files (with backups), and the loader adds a proxy DLL. It does not touch the launcher or copy-protection files and does not bypass any check. The optional "skip launcher" setting only presses the launcher's Play button for you. A contribution that changes copy protection is closed without review (see the [contributing guide](contributing-guide.md)).

### Is it official?

No. Defender's Forge is an unofficial fan project, not made, endorsed or supported by Trendy Entertainment or the publishers of Dungeon Defenders. It ships no game files and no game art. MIT license.

### Is Linux supported?

Only as an experiment: the editor runs on Node.js there; the loader and live editing are Windows only, and the Linux executable has never been run on a Linux machine. See [Linux and Wine](linux-wine.md).

### What is finished and what is not?

The [roadmap](roadmap.md) lists what is done, what is next, ideas, and what is not planned, with the limits stated plainly. What was verified in the real game and what only ran in offline tests is in the [feature matrix](feature-matrix.md).

## Safety

### Is it safe for my saves?

Every write backs up first and every backup has an undo, and a save write is read back and compared. Still, keep your own copy of `DunDefHeroes.dun` before you start experimenting. See [My items](guide-save.md).

### Can I always get back to the original game?

Yes, as long as you keep `ModTool\data\backup`: **Restore original game** puts the shipped files back, byte for byte. Deleting `Binaries\Win32\dinput8.dll` (and the 64-bit one) removes the loader. If you used `Background=1`, set it to `0` and start the game once to restore your display setting (see [Troubleshooting](troubleshooting.md)).

### Can a mod damage my computer?

Mods run in a sandbox: no file access beyond a few named folders, no programs, no `load`, `dofile` or `require`, 0.1 seconds of CPU time per hook and a 96 MB memory cap. A mod can still crash or confuse the game, so install mods from people you trust and read them: they are plain text.

### Why does Windows or my antivirus complain?

A `dinput8.dll` that sits in a game folder and a program that is not code-signed look, to some security software, like what cheat tools do. The project's builds are not signed and no scan results are published. You can read all the source, build the DLL and the program yourself, or run the tool with Node.js. If you add an exclusion, add only the `ModTool` folder and the two `dinput8.dll` files. See the antivirus section of the [install guide](install.md).

### Windows asks about the firewall. Allow or cancel?

It depends on which program asks:

- **The editor** (the black window or the `.exe`): press **Cancel**. It listens on `127.0.0.1`, your own PC, and needs no network access.
- **The game, when you host** with friends on your network: allow it on the **private** network. Hosting uses **UDP port 7777**. For friends over the internet you also need to forward that UDP port on your router, or use a VPN overlay or Easy connect (see [Host a game with a friend](tutorial-host-with-friend.md)).
- **Easy connect**: it may ask once. Allow it only if you use Easy connect.

### Can I use it online?

Mods change your local game. Playing online with modded files can desync or get you removed by other players. Hosting and joining by address was tested with two real game windows on one PC (loopback); a real network, more than two players and the real Steam client were not. See [Host a game with a friend](tutorial-host-with-friend.md).

## Using the tool

### Do I need to keep the black window open?

Yes, while you use the editor. Closing it stops the editor; the loader and the mods in the game keep working.

### Do I need the editor to run mods?

No. Once the loader and the mods are in place, start the game and the mods run. The editor is for managing them.

### Which build should I use, 32-bit or 64-bit?

Either. They are separate installs of the loader, mods, `forge.ini` and saves, and the **Mods** page has a switch and **Sync all mods to the other build**. The 32-bit build had the most testing.

### My 32-bit and 64-bit heroes are different. What do I do?

Close the game and press **Sync 32/64-bit** on the **My items** page. The default merge keeps the more advanced hero (matched by name and class) and unites the item boxes by item id; it writes the result to both builds after backing both up, reads it back, and offers **Undo last sync**. See [My items](guide-save.md).

### Why did my edit not change the items I already own?

The editor changes item templates. Items you own keep the stats stored in your save. Test with a newly dropped or bought item, or change owned items on the [My items](guide-save.md) page.

### Will it work after a game update?

The loader checks the engine layout and turns its hooks off if it does not recognise the build, leaving the game as it was. Item edits need to be applied again if the game replaces its data files.

### Why does the tool refuse to write?

The game is running. Close `DunDefGame.exe` (either build) first. Mod edits and package installs are allowed while the game runs because the loader reloads them.

### What is safe mode, and when do I use it?

Safe mode starts the game with no mods and no hooks (crash logging stays on). Use it to find out whether a mod breaks the game: **Workshop**, **Safe mode** tab, **Disable all**, or `SafeMode=1` under `[Forge]` in `ForgeMods\forge.ini`. `AutoSafeMode=1` does it by itself once after a start that never got going. Steps in [Troubleshooting](troubleshooting.md).

### Where are the crash reports?

`ForgeMods\crash-<time>.txt` next to `forge.log` (in `Binaries\Win32` or `Binaries\Win64`), at most three per run. The **Dev tools** page lists them and builds a bug-report bundle without saves. A report names the mod that was running, if any.

### What does `Background=1` do?

It makes the game run as a borderless window (the loader changes one line, `bBorderless`, in `Documents\Dungeon Defenders\Config\UDKCDTSettings.ini`) so a second game window does not wait at the splash while another is in front, and a game behind other windows keeps running. Set `Background=0` and start the game once to put the line back. Details: [Architecture](architecture.md) and [Troubleshooting](troubleshooting.md).

### Why does the dashboard show nothing?

It needs `Bridge=1` in `forge.ini` and the dashboard mod, and the game must be running past the loading screen. Steps in [Troubleshooting](troubleshooting.md).

## Mods

### Where do I learn to write a mod?

[Your first mod in 10 minutes](tutorial-first-mod.md), then [Writing Lua mods](lua-api.md) and the [Cookbook](cookbook.md). Press **F1** in game for the console.

### What do I do when the log says a mod ran too long?

Each hook, command or timer has 0.1 seconds of CPU time (a busy second game window on the same PC no longer causes it). Do less in one call, or spread work over time with `forge.every`. See [Troubleshooting](troubleshooting.md).

### How do I share a mod?

Export it as a `.forgemod` package on the [Mods page](guide-mods.md). Your friend installs it from the **Mods** or **Workshop** page. To offer it to the project, or to publish it yourself, see the [community guide](community.md).

### Can I add my own enemies, items or maps?

Items and enemies: yes, through Lua mods ([Add your own items and art](tutorial-items-art.md)). Maps: generated maps, yes ([Your first map](tutorial-first-map.md)). Own weapon or character models and new sounds: not available. The [roadmap](roadmap.md) says what the limits are.

### Can I help or contribute?

Yes: bug reports, tested mods, docs fixes and code. Start with the [contributing guide](contributing-guide.md) and the [community guide](community.md).

## Playing together

### Does multiplayer work?

Yes on the development PC: one game hosts from its menu (or with `forgehost start`) on **UDP 7777** and another joins by address (`forgejoin <address>`), two real game windows over loopback, also through Easy connect. Not tested: a real network between two computers, more than two players, the real Steam client, whole missions together. See [Multiplayer and Easy connect](multiplayer.md).

### Do I need port forwarding?

For friends over the internet, either forward **UDP 7777** on your router, or use a VPN overlay (ZeroTier, Radmin VPN, Tailscale: everybody installs the same one), or Easy connect (off until you switch it on in the Play page's settings). On one network (LAN) neither is needed.

### Why does my second game window hang at the splash?

It is not DRM. Exclusive fullscreen makes a new window wait in a Direct3D "device lost" loop until it gets the foreground. Click the window or Alt+Tab to it, or use `Background=1`. See [Troubleshooting](troubleshooting.md).

## Reporting a problem

Open an issue on GitHub with the contents of `ForgeMods\forge.log` (the **Dev tools** page can bundle it). Say which build you play (32 or 64-bit), which mods are on and what you expected. Questions and show-and-tell go in Discussions. See `CONTRIBUTING.md` in the tool folder and the [community guide](community.md).
