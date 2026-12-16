# Troubleshooting

Find your symptom, answer the questions in order, and stop at the first step that fixes it. Each entry says what to do exactly. Shorter answers to general questions are in the [FAQ](faq.md); the words used here are explained in the [glossary](glossary.md).

## First, know where the evidence is

| File | Where | What it tells you |
|---|---|---|
| `forge.log` | `Binaries\Win32\ForgeMods` or `Binaries\Win64\ForgeMods` (the **Mods** page and **Dev tools** page can show it) | the loader's version line, the layout check, `Mod <name> loaded`, every error and every message from your mods, prefixed with the mod name |
| `crash-<time>.txt` | the same folder, at most three per run | written when the game hits a fatal error; names the mod to switch off first |
| `forge.ini` | the same folder | the loader's options (`SafeMode`, `Background`, `Bridge`, `Structs`, `[Mods]` switches) |
| the black window | where the tool runs | the address of the editor and server-side errors |

The **Dev tools** page has a **Bug report** tab that bundles the log, the crash reports and your settings without saves. Attach that when you ask for help.

**Which build?** The 32-bit game and the 64-bit game each have their own `ForgeMods` folder, `forge.ini`, mods and saves. Look in the one that belongs to the `DunDefGame.exe` you started.

## 1. The tool will not start, or the page will not open

1. Does the black window say `Mod tool ready:  http://localhost:8777`?
   - **Yes.** Open that address yourself. Still nothing? Another program may block it; go to step 3.
   - **No, it closed at once.** Run it from a terminal to read the message: `node server\server.js` (or the `.exe` with `--game "<folder that contains UDKGame>"`). "Could not find the Dungeon Defenders folder" means the `.exe` or `ModTool` folder is not inside the game folder; move it there or pass `--game`.
2. Does the window say the port is in use?
   - Start on another port: `$env:PORT = 8790` in PowerShell before `node server\server.js` (the `.exe` also takes `--port 8790`), then open `http://localhost:8790`.
3. Does a **Windows Security Alert** ask about the firewall when the tool starts?
   - Press **Cancel**. The tool only listens on `127.0.0.1`, your own PC, so it needs no network access. (Hosting a game is a different prompt, see [section 8](#8-multiplayer).)
4. Did Windows SmartScreen or your antivirus block the `.exe` or `dinput8.dll`?
   - The project's files are not code-signed, so this can happen. Read [the antivirus section of the install guide](install.md); you can build both yourself from the source, or run the tool with Node.js instead of the `.exe`. If you add an exclusion, add only the `ModTool` folder and the two `dinput8.dll` files, never a whole drive.
5. Does a page say "Game is running" and refuse a write?
   - Close `DunDefGame.exe` (either build; both have the same name), then try again. Writes to game data and saves are refused while it runs. Mod edits and package installs are allowed while the game runs.

## 2. The loader is installed but the mods do nothing

Open `ForgeMods\forge.log` and look at the top.

1. Is there a line `Forge loader started in ...`?
   - **No.** The game did not load the DLL. Check that `dinput8.dll` (32-bit) or the 64-bit `dinput8.dll` from `loader\prebuilt` sits **next to the `DunDefGame.exe` you start** (`Binaries\Win32` or `Binaries\Win64`), then start the game again. Use **Play with Live Editing.bat** or **Play 64-bit with Mods.bat** to be sure.
2. Is there `64-bit layout check failed` or `Hooks: the script routine is not the expected build` or `Gave up: engine tables not found`?
   - The game build is not the one the loader was made for. Hooks are off, the game is untouched, and mods cannot run. Check that the game was not updated; the Releases page may have a newer loader. Report it with the log; do not edit the loader's addresses by hand.
3. Is there `SAFE MODE`?
   - Safe mode is on, so no mods load. Set `SafeMode=0` under `[Forge]` in `forge.ini`, then in the game press **F1** and type `forge reload`. If you did not set it, the boot guard did (see [section 3](#3-the-game-crashes-or-never-gets-to-the-menu)).
4. Is the mod listed as `Mod <name> loaded`?
   - **No, it says `is switched off`.** `forge.ini` has `<name>=0` under `[Mods]`. Remove the line or set `1`.
   - **No, it says `switched off by the crash guard`.** Type `crashguard restore <name>` in the console after you fixed or updated the mod.
   - **No, it says `failed to load`.** The text after it is the Lua error with a line number. Fix the file and save; it reloads by itself.
   - **Not mentioned at all.** The file must be in the `mods` folder of this build and end in `.lua` (not `.off` or `.txt`).
5. Does the log say `struct and list access is switched off`?
   - Put `Structs=1` under `[Forge]` in `forge.ini` (installing a package sets it for you), then type `forge reload`.
6. Is a hook silent? Look for `hook switched off after 20 errors`.
   - A hook that raised an error 20 times is off until the next reload. Read the first errors above that line, fix, save.
7. Does the log say `the mod ran too long (stopped)`?
   - A hook, command or timer used its 0.1 seconds of CPU time (loading a mod may use one second). Do less in one call and spread the work with `forge.every`; do not call `forge.all` in a loop (each call costs several milliseconds). A second game window on the same PC no longer causes this by itself.
8. Does the log say `register hooks ... at the top of the file`?
   - `forge.hook`, `forge.command` and `forge.tick` must be called while the file loads, not inside a callback.
9. Does a console command say "unknown"?
   - Check steps 4 and 6, then type `forge` in the console: it writes how many hooks and commands are registered to `forge.log`.
10. Does an option not show in the Settings page or the in-game menu?
    - The mod must call `forge.settings.declare` when its file loads. For the tool's Settings page the declaration must use literal tables; see [Settings](ref-settings.md).

## 3. The game crashes, or never gets to the menu

1. Does the game crash **while starting** (before the main menu)?
   - Start in **safe mode**: Workshop page, **Safe mode** tab, **Disable all** (it remembers which mods were on), or set `SafeMode=1` under `[Forge]` in `forge.ini`.
     - **Starts now.** A mod is the cause. Put mods back one at a time (or **Restore**), starting with the one named in the newest `crash-*.txt`.
     - **Still crashes.** Delete `dinput8.dll` next to the exe: if it then starts, the loader is involved, so report it with the log; if not, the problem is in the game or its setup (display, drivers, the launcher), not in Forge.
2. Does the log start with `WARNING: the previous run did not get past startup`?
   - The loader writes `ForgeMods\forge.booting` while the game starts and deletes it after 20 seconds (`BootCheckSeconds`). One left behind means the last start crashed or was closed early. Set `AutoSafeMode=1` under `[Forge]` and the next start after such a failure runs without mods once.
3. Does the log say `the previous start crashed: the mod "<name>" was switched off`?
   - The **crash guard** did that, using the crash report. Update or fix the mod, then type `crashguard restore <name>`. A mod you edit may be retried automatically (setting `retry_on_edit`).
4. Does the game crash **in play**?
   - Open the newest `crash-*.txt`. It says whether a mod's code was running (and which mod and which hook), the last game functions that ran, and the end of the log. Switch the named mod off first (`<name>=0` under `[Mods]`).
   - No mod is named: it is probably the game. Check your own item and map edits; **Restore original game** on the **Items** page puts the shipped files back byte for byte.
5. Does the game **go back to the menu** when a hero spawns?
   - A hero colour channel outside 0 to 2 does that. The editor limits prevent it; for an existing save use **Repair now** on **My items**.
6. Does a **custom map** send you back to the menu?
   - The `.upk` must be in `UDKGame\CookedPCConsole` **before the game starts**. Close the game, install the map, start the game again. See [Your first map](tutorial-first-map.md).
7. Does custom art look wrong?
   - See the table at the end of [Custom assets and art](custom-assets.md). A mostly red mesh preview means wrong axes.

To go back to the original game completely: **Restore original game** (items) and delete `Binaries\Win32\dinput8.dll` and `Binaries\Win64\dinput8.dll` (the loader). Nothing else in the game folder was changed.

## 4. Two game windows, a hang at the splash, windowed and borderless

**Symptom:** you started a second game window (the other build, or a test) and it sits at the splash screen forever.

1. Click the second window or press Alt+Tab to it.
   - **It continues.** That was the known cause: the game's exclusive fullscreen makes a new window wait in a Direct3D "device lost" loop (`D3DERR_DEVICELOST`) until it gets the foreground. It is not DRM and nothing is wrong with your install.
2. Do you want two windows at once without clicking?
   - Set `Background=1` under `[Forge]` in `forge.ini` and start the game. The loader changes one line of your game ini (`bBorderless=False` to `True`) so the game runs as a borderless window that keeps ticking behind other windows. Both builds become borderless together.
   - Side effects: the window is as big as your desktop, and the resolution setting is ignored.

**Put the display setting back.** The loader remembers the old value in `Documents\Dungeon Defenders\Config\forge.borderless.orig`.
1. Set `Background=0` (or remove the line) under `[Forge]` in `forge.ini` and start the game once. The loader puts `bBorderless=False` back and deletes the marker; `forge.log` says `Background=0: bBorderless put back to False`.
2. If you cannot start the game, edit `Documents\Dungeon Defenders\Config\UDKCDTSettings.ini` by hand: section `[UDKGame.CDTSettingsManager]`, set `bBorderless=False`, then delete `forge.borderless.orig`.
3. If the log says `bBorderless is already True`, you had borderless on before Forge; nothing was changed and nothing needs restoring.

**Startup videos missing.** `SkipIntro=1` renames three files in `UDKGame\Movies` (`Logo.mp4`, `UE3_logo.mp4`, `Cinematic0.mp4`) to `*.mp4.forge` while the game starts and puts them back at the menu or on a crash. If a crash or a killed process left `.mp4.forge` files behind, the next start puts them back; to do it yourself, rename them back (remove `.forge`).

## 5. The dashboard, profiler or Play page shows nothing

The live pages talk to the game through small files in `ForgeMods\bridge`; see [the architecture](architecture.md).

1. Is `Bridge=1` under `[Forge]` in `forge.ini`? It is `0` by default.
   - Set it to `1` (the loader reads it again every frame). Set it back to `0` when you are done: with the bridge on, scripts in `ForgeMods\bridge` run in the game.
2. Is the right mod installed in this build (`dashboard.lua`, `perfprobe.lua`, `forgejoin.lua`)? Is the page looking at the same build (32 or 64) that is running?
3. Is the game past the loading screen, and is it **ticking**? The bridge is serviced by the game's frame tick. A running game keeps answering behind other windows (measured, also minimised), but it may pause for a second or two when focus changes, and a page treats an old status file as stale.
4. Is the game in safe mode, or did the log say hooks are off? Then nothing runs.

## 6. Saves, items and builds

1. **I edited items but my own items did not change.** The editor changes item **templates**; items you own keep the stats stored in your save. Test with a newly dropped or bought item, or edit owned items on **My items**.
2. **Progress is missing after I wrote to the save.** The game saves only at certain points. Play to a wave end or return to the Tavern before quitting.
3. **The tool refuses to write a save.** Close the game first. Every write backs up into `ModTool\data\save-backups`; **Undo last save** restores the previous file.
4. **My 32-bit and 64-bit heroes differ.** The two builds have separate saves. Close the game and press **Sync 32/64-bit** on **My items**: the default merge keeps the more advanced hero (by name and class) and unites the item boxes by item id; the other choices copy one whole save over the other or make both match the newer one. Both builds are backed up to `data\save-backups\sync-<time>` first and **Undo last sync** restores them. The same from a terminal: `node server\sync-saves.js --merge`.
5. **The game loads the wrong save.** Read "Which hero save file the game loads" in `MODDING.md` and check the `DunDefHeroes.dun` of the build you start.
6. **I want everything back.** **Backups** page: automatic save backups with restore. **History**: snapshots, diff, restore. Your own copy of `DunDefHeroes.dun` before experimenting is the best backup.

## 7. Mods and packages

1. **A package says "not compatible" or fails to install.** Read the message on the **Workshop** page: it names a missing dependency, a conflict or a limit (200 mods (60 before 0.8.0), 200 KB per file, 3 MB per package). The compatibility checker reads the source without running it; it can miss dynamic code and can warn about code that is fine.
2. **A mod works in 32-bit but not in 64-bit (or the reverse).** The two builds have separate mod folders. Use **Sync all mods to the other build** on the **Mods** page, then `forge reload`.
3. **Two mods fight.** Both hooking the same function is allowed (the shipped `forgekeys` and `forgemenu` are an example, deliberately). Switch one off under `[Mods]` to find the pair.
4. **I want the loader out of the way for a moment.** `SafeMode=1`, or `<name>=0` for one mod. Both take effect on the next reload.

## 8. Multiplayer

First check which situation you are in:

- Two game windows on **one PC**: works (tested over loopback with a 32-bit host and a 64-bit client).
- A **friend over a network**: the pieces are in place and each was tested, but a real network between two computers has not been tested. Please report what happens.

1. Does the join end with **"Error initializing network layer."**?
   - The game is still on the Steam network driver. In the game console (F1) type `forgehost`: it writes the net driver to the log (and shows it). It must say `ip`.
     - **It says `steam`.** Turn on the `forgejoin` mod (setting `netdriver` = `ip`, the default), make sure you use the loader from `loader\prebuilt` of this version, then restart the game.
     - **It says `ip` and you still get the error.** Check the address and port you typed (`203.0.113.5:7777`); the game's own `open` command does nothing in this game, use `forgejoin <address>`.
2. Does a **second window on the same PC** hang at the splash? See [section 4](#4-two-game-windows-a-hang-at-the-splash-windowed-and-borderless).
3. Can your friend not reach you?
   - The game listens on **UDP 7777** (UDP only; TCP is not used). On the **same network (LAN)** use your local address and allow `DunDefGame.exe` through the Windows firewall (private network) when it asks.
   - Over the **internet**: forward **UDP 7777** on your router to your PC, allow the game in the firewall, and give your friend your public address. If your provider shares one public address between customers (carrier-grade NAT) forwarding cannot work.
   - No router access? Use a **VPN overlay** (ZeroTier, Radmin VPN or Tailscale; everybody installs the same one and uses the private address) or **Easy connect** (Play page, Settings, off until you switch it on). Easy connect may make Windows ask once about the program; allow it only if you use Easy connect.
   - Check that you are hosting: `forgehost` in the console prints the mode and players. To host without the menu: `forgehost start` on the main menu.
4. Does the Play page say **Not compatible**?
   - You and the host have different mods or a different game build. Press **Check**, read which mods differ, and **Install missing mods** from a package you have, or switch the extras off. The comparison uses a hash of the enabled mods; a changed mod file changes it.
5. Are you stuck in the host's game after it ended, or does the menu not come back after leaving?
   - Type `forgeleave` in the console. It asks the game to travel to the menu and repeats the request up to five times.
6. A mod command does nothing on the client.
   - Commands that change the whole game (`spawn`, `drop`, `map`, `chaos`, `boss` and similar) work only for the host. This is deliberate; the client's log says it was refused.

Not tested yet: a real network, more than two players, the real Steam client, a whole mission with two players, and passwords. See [Multiplayer and Easy connect](multiplayer.md).

## 9. Still stuck

1. Switch every mod off under `[Mods]` (or use safe mode). If the game then runs, switch them back one at a time.
2. Make a bug-report bundle on the **Dev tools** page.
3. Open an issue (the *Bug report* form) and say: the tool version (the `VERSION` file), 32 or 64-bit, which mods are on, what you did, what you expected, what happened, and what you could **not** check. Ask in Discussions if it is a question rather than a bug. Please do not post saves or your Steam id; the bundle leaves saves out.
