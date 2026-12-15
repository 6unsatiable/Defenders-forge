# Linux and Wine

**Status: untested.** Everything in this guide was written without a Linux machine. The editor was built for Linux (a Node
single-file program) and has never been run on Linux; the Lua loader has only ever run in Windows. The script `scripts/wine-test.sh`
exists so that someone with Linux can find out quickly what works. If you try it, please report what you saw, good or bad.

## What runs where

| Part | Needs | Expectation |
|---|---|---|
| Editor (the web tool) | Node.js 22 or newer, or `dist/defenders-forge-linux-x64` | Pure JavaScript; should run anywhere Node runs. Live editing is Windows only (it reads game memory through PowerShell). |
| Mod CLI (`tools/mod-cli.js`) | Node.js 22 or newer | Should work as is; it only reads and writes files. |
| Lua mods | the game | The mods are plain Lua; they behave the same wherever the game runs. |
| Loader (`dinput8.dll` proxy) | Windows or Wine | It is a Windows DLL. Under Wine it has to be loaded **native** instead of Wine's own `dinput8`. |
| The game | Windows or Wine / Proton | Dungeon Defenders on Linux normally runs through Steam Proton. Anti-cheat or copy protection behaviour under Proton was not examined. |

## 1. The editor on Linux

Use the game folder as it exists on your Linux disk (for Steam, usually under `~/.local/share/Steam/steamapps/common/`).

```
node --max-old-space-size=4096 server/server.js          # then open http://localhost:8777
# or the single-file build
chmod +x dist/defenders-forge-linux-x64
./dist/defenders-forge-linux-x64 --no-open --port 8777
```

Set `DD_GAME` to the game folder if the tool is not inside it, and `DD_DATA` for where backups and settings go:

```
DD_GAME="$HOME/.local/share/Steam/steamapps/common/Dungeon Defenders" DD_DATA="$HOME/forge-data" node server/server.js
```

Things to know:

* The editor finds out whether the game is running with `ps` on Linux. Under Wine or Proton the process is called `DunDefGame.exe`, which is matched.
* Editing and applying item changes to the game files should work like on Windows: the tool only copies and writes files. Backups are made first.
* Live editing and the memory check call PowerShell and will not work.
* Nothing here has been run on Linux, so file permission or path case problems are possible. Paths in the game folder are case sensitive on Linux.

## 2. Mods without the game

You can write and check mods on any machine:

```
node tools/mod-cli.js new my-mod
node tools/mod-cli.js lint my-mod
node tools/mod-cli.js test my-mod     # test-installs into a temporary tree, never your game
node tools/mod-cli.js pack my-mod
```

The lint step runs a real Lua syntax check when a Lua 5.4 interpreter is found (`LUA_EXE`, or `lua5.4` / `lua` on the PATH).
On Debian or Ubuntu, `sudo apt install lua5.4` is enough.

## 3. Testing the loader under Wine

The loader's test programs (struct marshalling, the x64 detour stub, settings and safe mode) are small Windows programs. They are built
on a machine that has the llvm-mingw toolchain (`bash loader/tests/run_tests.sh`) and land in `loader/build/test/`. They can then be run
under Wine, which checks that the Lua embedding and the settings code behave the same there:

```
scripts/wine-test.sh check
scripts/wine-test.sh loader
```

The script uses its own Wine prefix (`.wine-prefix-test` next to the repository), never `~/.wine`, and runs each program in a
throwaway folder. 32-bit programs need a Wine with 32-bit support (Wine 9 or newer in "WoW64" mode, or a multilib install).

To exercise the editor against a real game folder as well:

```
scripts/wine-test.sh editor --game "/path/to/Dungeon Defenders"
scripts/wine-test.sh all --game "/path/to/Dungeon Defenders"
```

The editor part starts the tool on `127.0.0.1` (a spare port, 8791 by default), requests its pages and API, and stops only the process
it started. It never starts the game.

## 4. Running the game with the loader under Wine or Proton

This is the step nobody has tried. The idea:

1. The loader is the file `dinput8.dll` next to `DunDefGame.exe`: the 32-bit build in `Binaries/Win32`, and the 64-bit build (built as `loader/build/dinput8_x64.dll`) as `dinput8.dll` in `Binaries/Win64`. On Windows it is already in place in this installation. Each build has its own `ForgeMods` folder beside it.
2. Wine only loads a game-local DLL in place of its own when told to. For plain Wine:
   `WINEDLLOVERRIDES="dinput8=n,b" wine DunDefGame.exe`.
   For Steam, set the launch option to `WINEDLLOVERRIDES="dinput8=n,b" %command%`.
3. Start the game once, then read `ForgeMods/forge.log`. A line "Forge loader started" means the proxy was loaded; a "layout check failed" line means the hooks were switched off on purpose because the engine layout did not match (the mods then do nothing, the game still runs).
4. Safe mode (`SafeMode=1` under `[Forge]` in `forge.ini`) starts the game with no mods if anything misbehaves.

What could go wrong, honestly: the loader finds engine functions by scanning for byte patterns in the game module. Wine's loader should not
change those bytes, but nothing has been verified. If the log shows the anchors were not found, the mods cannot hook anything.

## Reporting results

Use the Dev tools page, **Bug report**, to bundle `forge.log` and settings (it leaves your saves out), and say which Wine or Proton
version, which distribution, and which of the four parts above worked.
