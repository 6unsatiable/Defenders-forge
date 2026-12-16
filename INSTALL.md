# Installing Defender's Forge

Defender's Forge is a mod tool for **Dungeon Defenders** (the first game). It has two parts:

* **The editor**, a web page that runs on your own PC at `http://localhost:8777`. It edits item, hero and game data, your
  save, your Lua mods and your missions.
* **The loader**, a small `dinput8.dll` the game loads when it starts. It runs Lua mods inside the game, and they reload
  while the game is running.

This guide takes you from nothing to a game that runs mods.

> **Unofficial project.** Defender's Forge is not made, endorsed or supported by the makers or publishers of Dungeon
> Defenders. It ships **no game files**: you need your own legitimate copy of the game, and the tool works on the files
> in that copy. It makes **no DRM, launcher-check or copy-protection changes** and never touches those files (the
> optional "skip launcher" setting only presses the launcher's Play button for you). Playing online with modded files can desync a game or get you removed by other players.
> Released under the MIT license, see [LICENSE](LICENSE).

## Contents

1. [Requirements](#1-requirements)
2. [Choose your method](#2-choose-your-method)
3. [Where to put things](#3-where-to-put-things)
4. [Method A: the Windows program](#4-method-a-the-windows-program)
5. [Method B: run from source with Node.js](#5-method-b-run-from-source-with-nodejs)
6. [Method C: Linux (experimental)](#6-method-c-linux-experimental)
7. [First start walk-through](#7-first-start-walk-through)
8. [Installing the loader](#8-installing-the-loader)
9. [Installing mods](#9-installing-mods)
10. [forge.ini options](#10-forgeini-options)
11. [Tool settings](#11-tool-settings)
12. [Saves and backups](#12-saves-and-backups)
13. [Updating](#13-updating)
14. [Uninstalling](#14-uninstalling)
15. [Safe mode and crash reports](#15-safe-mode-and-crash-reports)
16. [Antivirus and Windows warnings](#16-antivirus-and-windows-warnings)
17. [Common problems](#17-common-problems)
18. [FAQ](#18-faq)

## 1. Requirements

| You need | Notes |
|---|---|
| Your own copy of Dungeon Defenders | The Windows version, installed on your PC. 32-bit (`Binaries\Win32`) and 64-bit (`Binaries\Win64`) are both supported; the tool handles each one separately. |
| Windows 10 or 11 | Needed for the loader and live editing. |
| A web browser | The editor is a page at `http://localhost:8777`. |
| Node.js 22 or newer | **Only** for running from source (method B). Not needed for the Windows program (method A). The project's tests run on Node 22. |
| A text editor | Optional, for editing `forge.ini` and Lua mods by hand (Notepad is enough). |

Close the game before you install, apply or restore anything. The tool refuses to write while `DunDefGame.exe` is running.

## 2. Choose your method

| | Method | Good for | Needs |
|---|---|---|---|
| **A** | Windows program (`defenders-forge-win-x64.exe` from the [Releases page](https://github.com/6unsatiable/Defenders-forge/releases)) | Most people | Nothing else |
| **B** | Run from source with Node.js (clone or download this repository) | Trying the newest code, building the loader yourself, contributing | Node.js 22 or newer |
| **C** | Linux binary or Node on Linux | Editing only, experimental | See [section 6](#6-method-c-linux-experimental) |

The loader (`dinput8.dll`) and live editing are Windows only. Methods A and B both end in the same place: a tool in a browser
tab, plus the loader copied into the game's `Binaries` folders.

## 3. Where to put things

The tool needs to know your **game folder**: the folder that contains `UDKGame` and `Binaries`. Everything below uses
`<game>` for it.

```
<game>\
  Binaries\
    Win32\DunDefGame.exe          32-bit game
      dinput8.dll                 the loader (you add this, section 8)
      ForgeMods\                  created by the loader on first start
    Win64\DunDefGame.exe          64-bit game
      dinput8.dll                 the loader, 64-bit build (you add this)
      ForgeMods\
  UDKGame\                        game data (CookedPCConsole, Localization, Config, Movies)
  ModTool\                        this project (method B), or where you put the .exe (method A)
```

The easiest setup is a folder named `ModTool` directly inside `<game>`. Then the tool finds the game on its own and the
three `.bat` files in this repository work as they are (they use `..\Binaries\Win32` and `..\Binaries\Win64`).

You can put the tool somewhere else if you tell it where the game is (`--game` for the Windows program, `DD_GAME` for both
methods). In that case the `.bat` files that start the game will not find `..\Binaries`: start the game yourself or edit the
path in the batch file.

## 4. Method A: the Windows program

1. Download `defenders-forge-win-x64.exe` from the [Releases page](https://github.com/6unsatiable/Defenders-forge/releases).
2. Create a folder `ModTool` inside your game folder and put the file there:

   ```powershell
   $game = "C:\path\to\Dungeon Defenders"      # the folder that contains UDKGame and Binaries
   New-Item -ItemType Directory -Force "$game\ModTool" | Out-Null
   Move-Item "$HOME\Downloads\defenders-forge-win-x64.exe" "$game\ModTool\"
   ```

3. Start it by double-clicking it, or from PowerShell:

   ```powershell
   & "$game\ModTool\defenders-forge-win-x64.exe"
   ```

   A black window opens and your browser goes to `http://localhost:8777`. Keep the black window open while you use the tool.

If the program is not inside the game folder (or one of the folders in it), point it at the game:

```powershell
& "C:\Tools\defenders-forge-win-x64.exe" --game "$game"
```

The program looks for `UDKGame\CookedPCConsole` in its own folder and up to four parent folders, then in the current folder
and its parents. If it finds nothing it prints a message and waits for Enter.

### Program options

Run it with `--help` to see them.

| Option | Meaning | Default |
|---|---|---|
| `--game <folder>` | The Dungeon Defenders folder (the one that contains `UDKGame`). Same as the `DD_GAME` environment variable. | Looked up from the program's folder, then the current folder |
| `--data <folder>` | Where the tool keeps its backups and settings. Same as `DD_DATA`. | `forge-data` next to the program |
| `--port <n>` | Port of the web page. | `8777` |
| `--no-open` | Do not open the browser. | Opens the browser |
| `--sync-saves ...` | Runs the save-sync command line instead of the editor (see [section 12](#12-saves-and-backups)). | |

The program unpacks its files to `%LOCALAPPDATA%\DefendersForge\app-<build>` the first time it runs (it keeps the newest three
builds). You can set `DD_CACHE` to use another folder. Nothing is installed anywhere else.

> The Windows program is not code-signed. See [section 16](#16-antivirus-and-windows-warnings).

## 5. Method B: run from source with Node.js

1. Install [Node.js](https://nodejs.org/) 22 or newer and check it:

   ```powershell
   node --version
   ```

2. Get the code into a folder called `ModTool` inside your game folder. With git:

   ```powershell
   $game = "C:\path\to\Dungeon Defenders"
   git clone https://github.com/6unsatiable/Defenders-forge.git "$game\ModTool"
   ```

   Without git, use **Code > Download ZIP** on the GitHub page, extract it, and rename the extracted folder to `ModTool`
   inside your game folder. There is nothing to `npm install`: the tool uses only what ships with Node.

3. Start the editor. Double-click **Start Mod Tool.bat**, or run:

   ```powershell
   cd "$game\ModTool"
   node --max-old-space-size=4096 server\server.js --open
   ```

   Your browser opens `http://localhost:8777`. Keep the black window open.

If `ModTool` is not inside the game folder, set the game folder with an environment variable first:

```powershell
$env:DD_GAME = "C:\path\to\Dungeon Defenders"
node --max-old-space-size=4096 server\server.js --open
```

### Environment variables

| Variable | Meaning | Default |
|---|---|---|
| `DD_GAME` | The game folder (contains `UDKGame`). | The folder above `ModTool` |
| `DD_DATA` | Where backups and settings go. | `ModTool\data` |
| `PORT` | Web page port. | `8777` |
| `DD_LANG` | Language files that are modded. Only English is supported. | `INT` |

The server listens on `127.0.0.1` only, so other computers cannot reach it.

## 6. Method C: Linux (experimental)

**Status: untested.** The Linux binary was built but has never been run, and the loader has only ever run on Windows. The
editor is plain JavaScript and should work anywhere Node runs. Live editing (it reads game memory through PowerShell) and the
loader are Windows only.

```bash
# from source, inside a clone of the repository
node --max-old-space-size=4096 server/server.js          # then open http://localhost:8777

# or the single-file build (from the Releases page, if one is attached)
chmod +x defenders-forge-linux-x64
./defenders-forge-linux-x64 --game "/path/to/Dungeon Defenders" --no-open
```

Set `DD_GAME` (or `--game`) to the folder that contains `UDKGame`, and `DD_DATA` for where backups should go. Paths in the
game folder are case sensitive on Linux. Running the game with the loader under Wine or Proton is described, with all its
open questions, in [docs/linux-wine.md](docs/linux-wine.md). Please report what you find.

## 7. First start walk-through

1. Start the tool (section 4 or 5). The page at `http://localhost:8777` opens. The status pill at the top shows
   "Loading..." and then the state of the game.
2. On the **first run** the main page offers a welcome card with **Start setup**. It opens the **Setup wizard** on the
   **History** page (titled "Save history & setup"). The wizard checks:
   * the game folder and `UDKGame\CookedPCConsole`,
   * which builds exist (32-bit, 64-bit, or both),
   * whether the loader is installed in each build,
   * whether `ForgeMods` and `forge.ini` exist,
   * whether the starter package is installed,
   * whether a hero save exists.

   Each check shows OK, a warning or a problem, with a button for what the tool can do for you. You can run through the wizard
   later too.
3. Use the top bar to move between pages: **My items**, **Mods**, **Settings**, **Workshop**, **Balance**, **Backups**, **Missions**, **History**, **Builds**,
   **Docs**, **Dev tools**, **Dashboard** and a few more. The start page is the items editor.
4. In the items editor, pick an item on the left, edit it on the right and watch the preview. Edits are saved
   automatically in the tool's data folder but do **not** touch the game until you press **Apply to game** (with the game closed).
   **Restore original game** puts the shipped files back.

If the status pill says the game folder was not found, see [Common problems](#17-common-problems).

## 8. Installing the loader

The loader is the file `dinput8.dll` next to `DunDefGame.exe`. The game loads it at startup, and it passes everything through
to Windows' own `dinput8.dll`. It is only needed for Lua mods (and the Dashboard); the item editor, save editor and live editing
work without it.

There are two builds, and each game build needs its own:

| Game build | Folder | File to copy | Name it must have in the game folder |
|---|---|---|---|
| 32-bit | `Binaries\Win32` | `dinput8.dll` | `dinput8.dll` |
| 64-bit | `Binaries\Win64` | `dinput8_x64.dll` | **`dinput8.dll`** (rename it) |

### Where to get the files

* **Releases page**: if the release you downloaded lists loader DLLs, use those.
* **From a source checkout**: the repository contains `loader\build\baseline\dinput8.dll` and `dinput8_x64.dll`. These are an
  **older** known-good build. It has no safe mode, no `forge.ini` settings beyond the basics and no struct access (the strings
  `SafeMode`, `AutoSafeMode`, `Structs` and `CrashTest` are not in it), so several starter mods will not work with it.
  The current loader is built from `loader\proxy.cpp` into `loader\build\dinput8.dll` and `loader\build\dinput8_x64.dll`: see
  [section 16](#16-antivirus-and-windows-warnings) for how to build it yourself. A copy of the current builds is kept in
  `loader\prebuilt` (see its README.txt for checksums); the Setup wizard installs from `loader\build` and falls back to
  `loader\prebuilt` when that folder is missing.

### Step by step

1. **Close the game.**
2. Copy the loader into place (adjust the source folder to where your DLLs are):

   ```powershell
   $game = "C:\path\to\Dungeon Defenders"
   $dlls = "$game\ModTool\loader\build"   # or "$game\ModTool\loader\prebuilt" if you did not build it

   # 32-bit build
   Copy-Item "$dlls\dinput8.dll"     "$game\Binaries\Win32\dinput8.dll"

   # 64-bit build (note the rename)
   Copy-Item "$dlls\dinput8_x64.dll" "$game\Binaries\Win64\dinput8.dll"
   ```

   Only copy the build(s) you actually play. If a `dinput8.dll` already exists in the target folder (from another tool), keep a
   copy of it first, because the loader replaces it.

   Alternatively, use the Setup wizard's loader **Install** (or **Update**) button (History page) when the bundled DLL is found. It copies the
   file for you and keeps a copy of any different `dinput8.dll` it replaces in `ModTool\data\history\loader-backup`.
3. **Start the game through a batch file** so it runs without administrator rights (see below):
   * 32-bit: **Play with Live Editing.bat**
   * 64-bit: **Play 64-bit with Mods.bat**
4. Wait until the game has reached the menu, then look at what appeared in the game folder:

   | File or folder | Appears | What it is |
   |---|---|---|
   | `ForgeMods\` | on the first start | everything the loader keeps for this build |
   | `ForgeMods\mods\` | on the first start | your Lua mods (`*.lua`) |
   | `ForgeMods\forge.ini` | on the first start, if it does not exist | settings, see [section 10](#10-forgeini-options) |
   | `ForgeMods\forge.log` | on the first start | the loader's log |
   | `ForgeMods\forge.booting` | while the game starts | a marker removed after the game has run 20 seconds |

5. **Verify it loaded.** Open `Binaries\Win32\ForgeMods\forge.log` (or `Win64`). A working loader writes a line like:

   ```
   [12:34:56] Forge loader started in <path>\DunDefGame.exe (pid 1234), Lua 5.4.9
   ```

   Once mods are installed it also writes `Mods: N loaded, N hook(s), N command(s), ...`. You can also check on the **Mods**
   page (top bar): it shows whether the loader is installed and the last start. For a quick test in game, press **F1** to open
   the console and type `forge reload`.

   ```powershell
   Get-Content "$game\Binaries\Win32\ForgeMods\forge.log" -Tail 20
   ```

6. In the 64-bit build, a line `64-bit layout check failed: ...` followed by `Hooks are off; the game is unaffected.` means your
   game build is not the one the loader was made for. The game still runs, but mods do nothing. The 32-bit build also checks for
   the engine tables and gives up with a log line if they are not found.

### Why the batch files

`Play with Live Editing.bat` and `Play 64-bit with Mods.bat` set `__COMPAT_LAYER=RunAsInvoker` and start `DunDefGame.exe` with
`-nostartupmovies` from the right folder. If your game is set to *Run as administrator*, that setting blocks live editing and
loader tests; the batch files start it normally, once, and change no Windows setting. If you start the game another way (for
example from Steam), the loader is still loaded because the game itself loads `dinput8.dll`.

If you started the editor from a folder that is not `<game>\ModTool`, these batch files will not find the game. Copy them next
to `<game>\ModTool` or edit the `cd /d` line.

## 9. Installing mods

Mods are Lua files in `Binaries\Win32\ForgeMods\mods` (or `Win64`). Each build has its own folder.

### The starter package (all example mods)

`packages\forge-starter-2.3.forgemod` contains all 61 Forge mods (god mode, cheats, in-game menu, damage meter, combat HUD,
loot filter, quests, arena, New Game+, item and hero packs, accessibility mods and more). Install it for each build you play:

1. Open the **Workshop** page in the tool.
2. Pick the **32-bit** or **64-bit** build switch at the top.
3. Find **Forge Starter Pack** and press **Install**. A review opens first (what is inside, overlaps with installed mods, anything
   risky). Confirm. The review flags `maps`, `layout` and `shoppinglist` for `load(`; in this package those are the mods' own
   functions with that name, not code loaded from text, so you can accept it.

The Setup wizard has a button for the same thing. Mods are copied into `ForgeMods\mods`; the loader picks them up within a
second, even while the game runs. Installed packages are listed in `ForgeMods\packages.json`.

### Structs=1

Many of the starter mods (the item box editor, maps, menu pages) read and write game structs and lists. That is switched off
by default in the loader. **Done automatically:** installing a package or a mod whose source calls the struct/list API
(`obj:array`, `obj:struct`, `forge.callx`) or has a header line `-- Needs: Structs` sets `Structs=1` under `[Forge]` in that
build's `forge.ini`, leaving every other byte of the file alone (it never creates `forge.ini` and never turns the key off).
Verify by opening `ForgeMods\forge.ini` and checking that `[Forge]` contains:

```ini
Structs=1
```

Then type `forge reload` in the in-game console (F1) or restart the game for it to take effect.

### The logo package (optional, `FG_ForgeLogo.upk`)

The mod `forgelogo.lua` draws a Defender's Forge logo on the title screen and the main menu. It works by itself (it draws the logo from boxes and text).
For the sharper picture version install the texture package. It is one file, `UDKGame\CookedPCConsole\FG_ForgeLogo.upk` (about 700 KB), and the game reads it
when it starts, so close the game first. The `.forgemod` packages only carry Lua files, so this is a command (Node.js needed):

```powershell
cd "$game\ModTool"
node tools\build-logo.js status      # is it installed, which md5, is the game running
node tools\build-logo.js install     # copies assets\logo\FG_ForgeLogo.upk; refuses while the game runs; never replaces a file it did not install
node tools\build-logo.js uninstall   # removes it again (only the file it installed, unchanged)
```

It records what it did in `ModTool\data\logo-installed.json`. Uninstalling by hand works as well: delete `FG_ForgeLogo.upk` from `CookedPCConsole` with the game closed (the mod
then draws the vector look). To turn the logo off without touching files: Mod settings > Defender's Forge logo > off, or `forgelogo=0` under `[Mods]` in `forge.ini`.
Options, positions and what was learned: MODDING.md, section "Main menu logo".

### A single mod

* On the **Mods** page press **Install mod...** and pick a `.lua` file, or copy the file straight into
  `ForgeMods\mods`. Names may use letters, digits, `-` and `_` only.
* **Install package...** on the same page (or the Workshop page) installs a `.forgemod` file you downloaded.
* To use a mod in both builds: **Copy to other build** (one mod) or **Sync all mods to the other build** (copies missing or
  newer mods, never deletes, does not copy the on/off switches).

Only install mods from people you trust. Mods run in a sandbox (no files, no programs, 0.1 s per hook), and the installer
warns about risky code, but a mod can still change your game.

### Switching mods on and off

* On the Mods page, use the switch next to a mod. It writes `<modname>=0` under `[Mods]` in `forge.ini`.
* By hand: add the name under `[Mods]`:

  ```ini
  [Mods]
  godmode=0
  ```

  Remove the line (or set `1`) to switch it back on.
* A file renamed to end in `.off` (for example `trace.lua.off`) is ignored by the loader.
* Deleting a mod on the Mods page moves it to `ForgeMods\mods-removed`; nothing is erased.

In game, press **F1** for the console. `forge reload` reloads everything, and every command a mod adds works there.

## 10. forge.ini options

`ForgeMods\forge.ini` is a plain text file in each build's `ForgeMods` folder. Keys are not case sensitive. Only the keys below
exist in the loader. The loader re-reads it while the game runs for some settings, but `SkipLauncher`, `SkipIntro`, `SafeMode` and `AutoSafeMode`
matter at game start. To be sure, close the game before you change `forge.ini` and restart it afterwards (the Workshop page
also asks for a closed game when it changes safe mode).

| Section | Key | Default | Meaning |
|---|---|---|---|
| `[Forge]` | `SkipLauncher` | `1` | Presses the launcher's Play button for you. Set `0` to use the launcher yourself. |
| `[Forge]` | `SkipIntro` | `1` | Hides the three startup videos (`Logo`, `UE3_logo`, `Cinematic0` in `UDKGame\Movies`) only while the game starts, then puts them back. |
| `[Forge]` | `Background` | `0` | `1` sets `bBorderless=True` in your game ini (`Documents\Dungeon Defenders\Config\UDKCDTSettings.ini`, shared by the 32 and 64-bit game) so the game runs as a borderless window and keeps running while another window is in front (two game windows at once). Needed at game start. Setting it back to `0` and starting the game puts your old value back (remembered in `Config\forge.borderless.orig`). A `-borderless` command-line switch does NOT work in this game. |
| `[Forge]` | `Structs` | `0` | `1` lets mods read and write structs and lists (`obj:array`, `forge.callx`). Needed by many starter mods. |
| `[Forge]` | `SafeMode` | `0` | `1` loads no mods at all; crash logging stays on. See [section 15](#15-safe-mode-and-crash-reports). |
| `[Forge]` | `AutoSafeMode` | `0` | `1` starts in safe mode once when the last start never got past its first 20 seconds. |
| `[Forge]` | `Bridge` | `0` | `1` lets test scripts in `ForgeMods\bridge` run (needed by the Dashboard controls and automated tests). Keep `0` normally. |
| `[Forge]` | `CrashTest` | `0` | `1` allows `forge.crashtest()` so you can test the crash report. Keep `0`. |
| `[Mods]` | `<modname>` | `1` | `0` switches that mod off. |

The loader writes a starting `forge.ini` when none exists. It contains `SkipLauncher`, `SkipIntro`, `Structs=0`, `SafeMode`
and `AutoSafeMode`; add `Bridge` or `CrashTest` yourself if you need them. Mod authors can add their own settings pages
through the in-game menu; see [MODDING.md](MODDING.md).

## 11. Tool settings

| What | How |
|---|---|
| Port | `--port <n>` (Windows program) or the `PORT` environment variable. Default `8777`. |
| Game folder | `--game` or `DD_GAME`. |
| Where backups and settings live | `--data` or `DD_DATA`. Default is `ModTool\data` (source) or `forge-data` next to the program. |
| Language | `DD_LANG`, default `INT`. Only the English files are modded. |
| Open the browser | `Start Mod Tool.bat` and the `--open` flag of `server\server.js` open it. The Windows program opens it by itself unless you pass `--no-open`. |
| Automatic 32/64-bit save sync | Switch it on in the Sync panel on the **My items** page. It creates `data\auto-sync.on`; delete that file to turn it off. |
| Automatic save backups | **Backups** link in the top bar (section 12). |
| Safe mode switch | **Workshop** page, **Safe mode** tab. |

Do not delete `ModTool\data\backup` while mods are applied: it is what **Restore original game** uses.

## 12. Saves and backups

Each game build has its own hero save: `DunDefHeroes.dun`, `DunDefHeroes.dun.bak` and `SteamData\DunDefHeroes.dun`, all inside
`Binaries\Win32` or `Binaries\Win64`.

| What | Where the backup goes | How to restore |
|---|---|---|
| Item and hero edits applied to the game (`Startup_INT.upk`) | `data\backup\Startup_INT.upk` (a copy of the original, made before the first Apply) | **Restore original game** in the items editor |
| Changed localisation text | `data\backup\Localization` | **Restore original game** |
| Changed game rules file (`UDKGame\Config\UDKDundef.ini`) | `data\rules.ini.backup` | **Restore original game** |
| A save written with the **My items** page | `data\save-backups\<number>` before every write | **Undo last save** |
| A 32/64-bit save sync | `data\save-backups\sync-<time>`, both builds | **Undo last sync** |
| Automatic backups when the game starts | `data\autobackups\32` and `data\autobackups\64`, newest 10 kept (setting from 1 to 200) | **Backups** page, **Restore** |
| Manual backup | the same folder, never pruned | **Backups** page, **Back up now** |
| Snapshots, diffs and stats | `data\history` | **History** page (titled "Save history & setup") |
| A replaced mod | `ForgeMods\mods-removed` | copy it back into `ForgeMods\mods` |

Automatic backups happen only **while the tool is running**; start the tool before the game if you want one. Restoring is
refused while the game runs (the game rewrites its save on exit), and a "pre-restore" backup of what was there is made first.

The game saves only at certain points. If progress is missing, play to the end of a wave or return to the Tavern before you quit.

### Restoring by hand

With the game closed, copy the three save files back from the backup folder:

```powershell
$game = "C:\path\to\Dungeon Defenders"
$bak  = "$game\ModTool\data\autobackups\32\<backup-folder-name>"
Copy-Item "$bak\DunDefHeroes.dun"            "$game\Binaries\Win32\DunDefHeroes.dun"            -Force
Copy-Item "$bak\DunDefHeroes.dun.bak"        "$game\Binaries\Win32\DunDefHeroes.dun.bak"        -Force
Copy-Item "$bak\SteamData\DunDefHeroes.dun"  "$game\Binaries\Win32\SteamData\DunDefHeroes.dun"  -Force
```

Skip any line whose source file does not exist in that backup. Use `Win64` and `autobackups\64` for the 64-bit game.

### Syncing the 32-bit and 64-bit saves

The two builds do not share a save. On the **My items** page, **Sync 32/64-bit** merges them (the more advanced hero by
name and class wins, item boxes are united by item id) or copies one save over the other. Both builds are backed up first and
the result is read back and verified. From a command line, with the game closed:

```powershell
node server\sync-saves.js --auto --quiet
# or, with the Windows program
& "$game\ModTool\defenders-forge-win-x64.exe" --sync-saves --auto --quiet
```

Options: `--32to64`, `--64to32`, `--newest` (copy the newest save over the other instead of merging), `--force` (accept loss), `--quiet`, `--status` (print the state and exit). `--auto` is accepted but is the default behaviour. Exit code `0` means done or nothing
to do, `2` refused (game running, or progress would be lost), `1` error. See [docs/guide-save.md](docs/guide-save.md).

## 13. Updating

**Windows program (method A).** Close the tool, download the new `.exe` from the Releases page and replace the old one. Your
backups and settings stay in `forge-data` (or the folder you gave with `--data`). The program unpacks the new version by itself
on first start.

**From source (method B).**

```powershell
$game = "C:\path\to\Dungeon Defenders"
cd "$game\ModTool"
git pull
```

Without git, download the new ZIP and copy it over `ModTool`, but keep your `data` folder. Restart the tool afterwards.

**The loader.** The game must be closed. Copy the new DLL over the old one exactly as in [section 8](#8-installing-the-loader).
The Setup wizard marks the loader "older" when the bundled one is newer.

**Mods and packages.** The Workshop page shows an update button when a newer package is available. A file that gets replaced is
moved to `ForgeMods\mods-removed` first. Check the Workshop's compatibility check after updating.

**After the game updates.** If the tool says the game files changed since it started, restart the tool and apply again. If the
64-bit layout check in `forge.log` fails after a game update, the loader needs updating.

## 14. Uninstalling

Close the game first.

(Examples use `$game` for your game folder, set as in section 4.)

1. **Put the game data back.** In the editor press **Restore original game**. If you cannot start the tool, copy the backup
   manually:

   ```powershell
   Copy-Item "$game\ModTool\data\backup\Startup_INT.upk" "$game\UDKGame\CookedPCConsole\Startup_INT.upk" -Force
   ```

   If the backup is gone, use Steam's "Verify integrity of game files" (or reinstall the file from your own installation).
2. **Remove the loader** from each build you installed it in:

   ```powershell
   Remove-Item "$game\Binaries\Win32\dinput8.dll"
   Remove-Item "$game\Binaries\Win64\dinput8.dll"
   ```

3. **Remove the mods.** If you installed the logo package, run `node tools\build-logo.js uninstall` (or delete `UDKGame\CookedPCConsole\FG_ForgeLogo.upk`). Delete the `ForgeMods` folder in `Binaries\Win32` and `Binaries\Win64`. If you wrote your own mods,
   copy them out first. (Your saves are not in this folder.)
4. **Check the intro videos.** The loader hides `UDKGame\Movies\Logo.mp4`, `UE3_logo.mp4` and `Cinematic0.mp4` as `*.mp4.forge`
   only while the game starts and puts them back. If a `.mp4.forge` file is left (the game crashed during start), rename it back
   to `.mp4`.
5. **Remove the tool.** Delete the `ModTool` folder (or the `.exe`). For the Windows program, you can also delete
   `%LOCALAPPDATA%\DefendersForge` (the unpacked cache) and the `forge-data` folder.

Your hero saves are never deleted by uninstalling. If you edited a save and want the old one back, restore a backup first
(section 12).

## 15. Safe mode and crash reports

**Safe mode** starts the game with no mods and no Lua hooks (crash logging stays on). Use it to find out whether a mod breaks
the game.

* Easiest: **Workshop** page, **Safe mode** tab. It can also switch every mod off and later restore that set.
* By hand: set `SafeMode=1` under `[Forge]` in `ForgeMods\forge.ini`, start the game. Set it back to `0` and type
  `forge reload` to load mods again.
* Automatic: `AutoSafeMode=1` starts the next run in safe mode when the previous start never got past its first 20 seconds
  (the loader leaves `ForgeMods\forge.booting` behind until the game has run that long). Safe mode then lasts until the game is
  restarted.

**Crash reports.** When the game hits a fatal error the loader writes `ForgeMods\crash-<time>.txt` next to `forge.log` (at most
three per run). It names the mod to switch off first, lists the last game functions that ran and ends with the tail of the log.
The **Dev tools** page lists logs and crash reports and can make a bug-report bundle that leaves your saves out.

If nothing helps: switch every mod off under `[Mods]`. If the game then runs, switch them back on one at a time. Deleting
`Binaries\Win32\dinput8.dll` removes the loader completely.

## 16. Antivirus and Windows warnings

A `dinput8.dll` proxy that sits in a game folder and a program that is not code-signed look, to some security software, like
what cheat tools and malware do. You may see a SmartScreen "unknown publisher" prompt for the `.exe`, or a Windows Security
(Defender) or other antivirus alert for the DLL or the `.exe`. The project builds are **not code-signed** and no scan results
are published, so this guide cannot promise a clean scan.

What you can do:

* **Read the source.** Everything is in this repository: the loader in [loader/proxy.cpp](loader/proxy.cpp), the editor in
  [server](server) and [web](web), the Windows program in [build-exe](build-exe). Nothing in the editor leaves your PC:
  it listens on `127.0.0.1` only, and the only optional network use is the Workshop's package index fetch, which is off by
  default.
* **Build it yourself** and compare, or just use your own build.
  * **The loader** needs [llvm-mingw](https://github.com/mstorsjo/llvm-mingw) and the Lua 5.4.9 sources, and a bash shell (for
    example Git Bash). `loader\build.sh` looks for them in `$HOME/tools/llvm-mingw-20261202-ucrt-x86_64` and
    `$HOME/tools/lua-5.4.9/src`; set `LLVM_MINGW` and `LUA_SRC` to use other folders.

    ```bash
    cd loader
    bash build.sh all        # or: bash build.sh 32   /   bash build.sh 64
    ```

    This writes `loader/build/dinput8.dll` (32-bit) and `loader/build/dinput8_x64.dll` (64-bit). Without a toolchain, use the ready-made copies in `loader/prebuilt/`.
  * **The Windows program** is built with `Build Executables.bat` (it runs `node build-exe\build.js`). It needs Node.js 22 or
    newer, the official Linux `node` binary and `postject` in `%USERPROFILE%\tools` (override with `DD_TOOLS`, `LINUX_NODE`,
    `POSTJECT`); `node build-exe\build.js --only win` builds only the Windows file. The result lands in `dist\`.
    See [PROJECT_STATUS.md](PROJECT_STATUS.md) and [CONTRIBUTING.md](CONTRIBUTING.md).
* **Add an exclusion** only for the game's `ModTool` folder and the two `dinput8.dll` files, and only if you trust your build
  and have read the source. Do this in Windows Security under virus and threat protection settings. Do not exclude whole drives.
* **Report false positives** to your antivirus vendor. If you cannot accept the risk, do not install the loader; the editor
  works without it.

## 17. Common problems

| Problem | What to do |
|---|---|
| "Could not find the Dungeon Defenders folder" (Windows program) | Put the `.exe` inside the game folder, or run it with `--game "<folder that contains UDKGame>"`. |
| The tool says the game is running | Close `DunDefGame.exe` (either build; both have the same name). Writes are refused while it runs. |
| **Apply to game** or a save write says close the game | Close it, apply, then start the game. Mod edits and Workshop installs are allowed while the game runs (the loader hot-reloads). |
| The page does not open | Look at the black window for the address, open `http://localhost:8777` yourself. If the port is taken, start with another (`--port 8790`, or `$env:PORT = 8790`). |
| Windows asks about the firewall | The tool only listens on `127.0.0.1`, which is your own PC, so it does not need network access. Choose **Cancel** (do not allow public or private access). |
| Mods do nothing | Check that `dinput8.dll` is in the same folder as the `DunDefGame.exe` you start, then read `ForgeMods\forge.log` for the "Forge loader started" line and the layout check. Start with the batch files. |
| Starter mods fail with "struct and list access is switched off" | Reinstall the mod or package (that sets `Structs=1` in `forge.ini` automatically), or set it by hand under `[Forge]`, then type `forge reload` ([section 9](#9-installing-mods)). |
| Dashboard or live controls do nothing | The dashboard uses the test bridge (`Bridge=1`), and the game services it while it is running; with the default exclusive fullscreen a game that you minimise stays alive but a SECOND window may wait at the splash, so for two windows at once set `Background=1` in `forge.ini` (borderless). |
| Live editing cannot attach | Start the game with **Play with Live Editing.bat** (no administrator rights), then switch **Live: off** to on. Live editing is Windows only. |
| Mods are not shared between 32-bit and 64-bit | They have separate folders. Use **Sync all mods to the other build**. |
| Items I own did not change | The editor changes item templates. Owned items keep the stats in your save; test with new drops or use **My items**. |
| Hero sent back to the menu | A hero colour channel is outside 0 to 2. Use the editor limits or the save repair. |
| The game crashes | Open the newest `ForgeMods\crash-*.txt`; it names the mod to switch off first. See [section 15](#15-safe-mode-and-crash-reports). |
| Progress missing after a save write | The game saves only at certain points; play to a wave end first. |

More: [docs/troubleshooting.md](docs/troubleshooting.md).

## 18. FAQ

**Does this crack or unlock the game?**
No. You need your own copy. The tool changes game data files (with backups), and the loader adds a proxy DLL. It does not touch
launcher or copy-protection files and does not bypass any check.

**Is it safe for my saves?**
Every write backs up first and every backup has an undo. Still, keep your own copy of `DunDefHeroes.dun`
before you start experimenting.

**Can I use it online?**
Mods change your local game. Playing online with modded files can desync or get you removed by other players. The multiplayer
features were not tested with a real host and client (see [PROJECT_STATUS.md](PROJECT_STATUS.md)).

**Do I need to keep the black window open?**
Yes, while you use the editor. Closing it stops the editor; the loader and the mods in the game keep working.

**Do I need the editor to run mods?**
No. Once the loader and the mods are in place, start the game and the mods run. The editor is for managing them.

**Which build should I use, 32-bit or 64-bit?**
Either. They are separate installs of the loader, mods, `forge.ini` and saves. The 32-bit build had the most testing.

**Will it work after a game update?**
The loader checks the engine layout and turns its hooks off if it does not recognise the build, leaving the game as it was.
Item edits need to be applied again if the game replaces its data files.

**Is Linux supported?**
Only as an experiment ([section 6](#6-method-c-linux-experimental)).

**Where do I learn to write a mod?**
[MODDING.md](MODDING.md), [docs/lua-api.md](docs/lua-api.md) and the [cookbook](docs/cookbook.md). Press **F1** in game for
the console.

**Something is missing or wrong in this guide.**
Open an issue on GitHub with the contents of `ForgeMods\forge.log` (the **Dev tools** page can bundle it). See
[CONTRIBUTING.md](CONTRIBUTING.md).
