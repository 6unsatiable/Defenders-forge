# Glossary

Words you meet in the tool, the logs and the documentation, in alphabetical order. Defender's Forge is an unofficial fan project, not affiliated with or endorsed by Trendy Entertainment.

**32-bit and 64-bit build.** The game ships two programs: `Binaries\Win32\DunDefGame.exe` and `Binaries\Win64\DunDefGame.exe`. Each has its own loader DLL, its own `ForgeMods` folder, its own `forge.ini` and its own hero save. The tool's **Mods** page has a build switch. See [Architecture](architecture.md).

**AutoSafeMode.** A `forge.ini` option. When the previous start never got past its first seconds, the next start runs in safe mode once.

**Background.** A `forge.ini` option (`Background=1`) that makes the game run as a borderless window so it keeps ticking behind other windows and a second window can start. It edits one line of your game ini and puts it back when you set it to `0`.

**Boot guard.** The loader's check that the last start finished: it writes `ForgeMods\forge.booting` when the game starts and deletes it after 20 seconds (`BootCheckSeconds`). A file left behind means the last start did not get that far.

**Bridge (test bridge).** Small files in `ForgeMods\bridge` that connect the tool and the game. The game writes status files (`perf.json`, `mp.json`, `selftest`); the tool can drop a Lua script there that the game runs and answers in a `.out` file. Off unless `Bridge=1`.

**Build (hero build).** A saved hero set-up (class, level, gear) in the **Builds** page's library, shared as a `DDF1:` code. Not to be confused with a game build (32-bit or 64-bit) or a game version.

**Call (hook call).** The object a hook callback receives: it can read and change the arguments of the game function being called (`call:get`, `call:set`), block it (`call:block`, optionally with a result).

**Cookbook.** The page of small example mods in `docs/cookbook/`; each is one file you can copy.

**Crash guard.** Loader feature that switches off the mod blamed for a crash during start-up, remembered in `ForgeMods\crashguard.json`. `crashguard restore <mod>` allows it again.

**Crash report.** `ForgeMods\crash-<time>.txt`, written when the game hits a fatal error. It says whether mod code was running and which mod.

**D3DERR_DEVICELOST.** A Direct3D status meaning the graphics device is not available to a window (for example it is not in the foreground in exclusive fullscreen). A second game window waits in a loop on it at the splash screen until it gets the foreground. See [Troubleshooting](troubleshooting.md).

**dinput8.dll (the loader).** The file the game loads for keyboard and mouse input. Defender's Forge's copy sits next to the exe, starts the Lua mods, and forwards the real input calls to Windows' own `dinput8.dll`. Deleting it removes the loader.

**Easy connect.** An optional tunnel between two copies of the tool that lets friends join without port forwarding. Off until you switch it on. See [Multiplayer and Easy connect](multiplayer.md).

**Extension.** A file in `server/ext/` that adds routes to the tool server (one per feature area).

**ForgeMods.** The folder next to the game exe that belongs to the loader: `mods\`, `forge.ini`, `settings.ini`, `forge.log`, `crash-*.txt`, `bridge\`, `data\` and more.

**forge.ini.** The loader's options file in `ForgeMods`. Section `[Forge]` has the loader options (`SkipLauncher`, `SkipIntro`, `Bridge`, `Structs`, `SafeMode`, `AutoSafeMode`, `Background`, `BootCheckSeconds`), section `[Mods]` switches single mods off with `<name>=0`.

**`.forgemod` package.** A zip with a `mod.json` and one or more Lua mods, used to share and install mods. See [Mods](guide-mods.md).

**forge.log.** The loader's log, in `ForgeMods`. It holds the version line, the layout check, `Mod <name> loaded` lines and every message and error from mods.

**Hook.** A Lua function a mod registers (`forge.hook`, `forge.after`) to run when the game runs a named script function, for example before a hero takes damage.

**Hot reload.** The loader notices a changed mod file (about twice a second) and reloads all mods without restarting the game. `forge reload` does it by hand.

**Invite code.** `DDJ1-...` text that holds a host's address, port, game build and a hash of the mods, used by the **Play** page. It never holds a password or your files.

**Item template.** The game's data object that defines an item (its base stats and names). The **Items** page edits templates. Items in your save keep the stats they already had.

**Lobby.** An optional list of open games that you host yourself with `tools/lobby-server.js`; the project does not run one.

**Loopback.** Connections from your PC to itself (`127.0.0.1`). The multiplayer tests used two game windows over loopback.

**Lua.** The scripting language mods are written in (version 5.4, embedded in the loader). See [Writing Lua mods](lua-api.md).

**Mod.** One `.lua` file in `ForgeMods\mods`. Also used for a package of mods.

**Mod-set hash.** A SHA-256 hash of the enabled mods' names and contents. If two players' hashes match, their mods are identical. The **Play** page compares them.

**Net driver.** The part of the engine that sends and receives game network traffic. The game normally uses the Steam one; `forge.netdriver("ip")` switches to the plain UDP driver so hosting works without Steam.

**Package (`.upk`).** The engine's file format for game data (items, maps, textures). Not the same as a `.forgemod` package.

**ProcessInternal / ProcessEvent.** Engine routines. Every ordinary script function runs through `ProcessInternal`, which is what the loader redirects to run hooks; `ProcessEvent` is what `forge.call` uses to call a game function from a mod. See [Architecture](architecture.md).

**Reflection.** The engine's own table of its classes, functions and properties. The loader reads it to find things by name.

**Safe mode.** Start the game with no mods and no hooks (crash logging stays on). `SafeMode=1`, the **Workshop** page's Safe mode tab, or `AutoSafeMode=1`.

**Sandbox.** The restricted Lua environment mods run in: no file or program access, a CPU time budget per callback and a memory cap.

**Struct and list access.** The loader feature (`Structs=1`) that lets mods read and write game structs and dynamic arrays.

**Sync 32/64-bit.** The **My items** action that makes the two builds' hero saves match, by merging or by copying the newer one.

**Tick.** One frame of the game. `forge.tick` callbacks run every frame, so they must be cheap.

**Trampoline.** A small piece of code that holds the first instructions of the hooked engine routine and jumps back into the rest of it, so the original can still run.

**UDK / Unreal Engine 3.** The engine the game is made with. Its scripting language is UnrealScript, which the hooks attach to.

**Workshop.** The tool's page for packages: the offline package index, the compatibility checker, install, and safe mode. The online index fetch is off by default.
