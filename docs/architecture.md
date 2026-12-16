# Architecture

How Defender's Forge is put together, from the browser page down to the byte patch in the game. It is written for people who change the project and for anyone who wants to know what the loader does to their game before they install it. Every statement was checked against the source files named next to it; where something is a measurement from the real game, the research notes are named instead.

Defender's Forge is an unofficial fan project. It is not affiliated with or endorsed by Trendy Entertainment. It ships no game files and no game art.

## 1. The parts

```text
 +-------------------------------- your PC ---------------------------------+
 |                                                                          |
 |  Browser pages  <--- HTTP + JSON, 127.0.0.1 only --->  Tool server       |
 |  web/*.html                                            server/server.js  |
 |                                                        server/ext/*.js   |
 |                                                              |           |
 |                              reads / writes, always backs up first       |
 |                                                              v           |
 |   data/ (backups, edits.json)      game folder: UDKGame/, saves,         |
 |                                    Binaries/Win32|Win64/ForgeMods/       |
 |                                                              ^           |
 |                       hot reload, log, status files          |           |
 |                                                              v           |
 |  DunDefGame.exe  <--  dinput8.dll (the loader: hooks + Lua 5.4 sandbox)  |
 +--------------------------------------------------------------------------+
```

The same picture as a drawing is in `docs/img/components.svg`.

| Part | Where | Language | Job |
|---|---|---|---|
| Tool server | `server/server.js`, `server/*.js` | Node.js 22+, no npm packages | reads the game's data packages, edits item templates, writes game files and saves with backups, serves the pages |
| Extensions | `server/ext/*.js` | Node.js | one file per feature area (Workshop, Play, Dashboard, History and so on); each answers a few `/api/...` routes |
| Pages | `web/*.html`, `web/*-page.js`, `web/nav.js`, `web/ui.js`, `web/ui.css` | plain HTML, CSS, JavaScript | the editor user interface; one shared navigation bar and one design system, see [the design system page](design-system.md) |
| Loader | `loader/proxy.cpp` | C++20 with Lua 5.4.9 inside | a `dinput8.dll` that the game loads; one source file builds both the 32-bit and the 64-bit DLL |
| Mods | `Binaries/Win32/ForgeMods/mods/*.lua` and the same for `Win64` | Lua 5.4 | game behaviour; 48 files ship in the starter package |
| Packages | `packages/*.forgemod`, `packages/index.json` | zip with `mod.json` | the way mods are shared and installed |
| Docs | `docs/`, `MODDING.md`, `README.md` | Markdown | the user documentation; `docs/build-docs.js` turns it into a static site |
| Tests | `tests/`, `loader/tests/` | Node.js, C++, Lua | offline suites on fake game trees; none needs the game running |
| Research | `research/` | notes and scripts | reverse engineering notebooks that the code and the documents cite |

Nothing in the tool talks to the network unless the user switched it on (the Workshop index fetch, Easy connect, lobby lists). The server binds `127.0.0.1` only.

## 2. Data flow

Four flows cover almost everything.

```text
 1. Item and rule edits (game closed)
    page -> POST /api/edit -> edits.json (data/) -> Apply -> Startup_INT.upk rewritten,
    original kept in data/backup, Restore puts it back byte for byte

 2. Mods (game open or closed)
    page -> /api/mods/... -> ForgeMods/mods/<name>.lua written atomically
    loader notices the newer timestamp (about every 500 ms) -> reloads all mods

 3. Live numbers and controls (game open, Bridge=1)
    mod writes ForgeMods/bridge/perf.json  -> server reads it (data only) -> page
    page -> server writes ForgeMods/bridge/<name>.lua -> loader runs it on the game
    thread -> answer in <name>.out -> server returns it

 4. Saves (game closed)
    page -> /api/save -> parse DunDefHeroes.dun -> rules check -> backup -> atomic write
    -> read back and compare; sync copies or merges the 32-bit and 64-bit saves
```

### 2.1 Item and rule edits

`server/upk.js` reads the game's package format (and `server/lzo.js` decompresses it). `server/assets.js` turns package objects into readable properties, `server/values.js` decodes and applies edits, and `server/rules.js` reads and writes the game rules in `UDKGame/Config/UDKDundef.ini`. Edits are stored in `data/edits.json`.

The first time you apply, the shipped compressed `Startup_INT.upk` is copied to `data/backup`. The tool tells its own written files from shipped ones by the package's compression flag, so a modified file can never be mistaken for the original and backed up over it (`isCompressed` in `server/server.js`). Names shown in the editor come from the `.INT` localisation files, which override names stored in the package. `DD_LANG` selects another language folder.

### 2.2 Mods

`server/mods.js` manages one build's `ForgeMods` folder. `server/builds.js` creates one manager per build (`32` or `64`) and adds the "copy to the other build" actions. Everything a manager does is confined to that build's `ForgeMods` folder. Writes go through `server/safe.js`, which writes `<file>.tmp` and renames it over the target, so a crash cannot leave half a file. Mod edits are allowed while the game runs because the loader reloads by itself; edits to game data and saves are refused while it runs (`server/gamerunning.js`, which looks for `DunDefGame`).

### 2.3 Live numbers and controls

This is the "test bridge", described in [section 5.6](#56-the-test-bridge). The tool never attaches to the game for this; it exchanges small files.

### 2.4 Live editing

Separate from the bridge: `server/live.js` finds the engine's name and object tables in the running game, learns the object layout from the engine's own reflection data and writes property values into memory. It starts `server/memio.ps1` as a PowerShell child process for the memory access (Windows only). It is started with **Play with Live Editing.bat** and a switch in the editor; it touches no files.

## 3. The tool server

`server/server.js` is one `http.createServer` handler. In order:

1. **Host check.** Only requests whose `Host` header is `localhost:<port>` or `127.0.0.1:<port>` are answered; anything else gets 403. This blocks DNS-rebinding attacks from web pages the user happens to visit.
2. **POST check.** A POST must have `Content-Type: application/json`, and if it has an `Origin` header the origin must be one of the same two hosts. Request bodies are capped at 5 MB.
3. **Extensions, GET.** Each `server/ext/*.js` `get(path, query, req)` is asked in file-name order. The first answer that is not `undefined` or `null` wins. An object is sent as JSON; `{__raw: true, body, type}` is sent as it is.
4. **Core routes** (`/api/items`, `/api/item`, `/api/mesh`, `/api/texture`, `/api/save`, `/api/install`, `/api/restore` and so on).
5. **Subsystem POST routes**: `/api/sync*`, `/api/mods/*`, `/api/packs/*`, `/api/missions/*`, then every extension's `post(path, body)`.
6. **Static files** from `web/`, by `path.basename` of the URL, so there is no path traversal; `/` is `index.html`. A browser asking for an unknown page gets `web/404.html`.
7. Any thrown error becomes a 400 with the message.

### 3.1 Extensions

An extension is a file `server/ext/<name>.js`:

```js
module.exports = (ctx) => ({
  get(path, query, req) { if (path === '/api/thing') return { ok: true }; },
  post(path, body)      { /* return an object to answer, nothing to pass */ },
});
```

`ctx` carries `game`, `data`, `root`, `gameRunning`, `builds`, `mods`, `packs`, `saves`, `pkg`, `port`. An extension that fails to load is reported on the console and skipped; the rest of the tool still starts. The shipped ones:

| Extension | Area |
|---|---|
| `workshop.js`, `modindex.js` | package index, compatibility checker, safe mode, update check |
| `lobby.js`, `tunnel.js` | Play page: invite codes, mod-set hash, lobbies, Easy connect UDP tunnel |
| `buildlib.js`, `buildsync.js` | hero build library, share codes, import and export, build sync into the game |
| `dashboard.js`, `perf.js`, `replay.js` | live numbers, per-mod frame cost, recorded timelines |
| `settings.js` | every mod's options, profiles, import and export |
| `wavedit.js`, `leveledit.js`, `balance.js`, `assets-import.js` | wave editor, level editor, balance, your own meshes and textures |
| `history.js`, `savebackup.js`, `devtools.js`, `docs.js` | snapshots and setup wizard, automatic save backups, logs and Lua console, documentation |

Rules every extension follows: validate every name that becomes a path, never put file or package data into `innerHTML`, refuse writes to the game while it runs, and go through the existing backup path.

### 3.2 Pages

A page is `web/<name>.html` plus `web/<name>-page.js`. It loads `style.css` and `/nav.js`; `nav.js` builds the shared navigation bar from its `PAGES` list (four groups: Edit, Mods, Play, Care) and loads `ui.css`, `brand.js` and `ui.js`, which give every page the same components, the command palette (`Ctrl+K`) and friendly error handling. `tests/web-nav-tests.js` fails if a page is missing from the list or does not load the shared script.

## 4. Packaging

**Mod packages.** A `.forgemod` file is a zip with `mod.json` (`format`, `id`, `name`, `version`, `author`, `description`, `mods`, `depends`, `conflicts`, `loader`) and `mods/<name>.lua`. `server/modpack.js` has its own zip reader and writer (no dependency) and limits: 200 mods (60 before 0.8.0), 200 KB per file, 2 MB unpacked, 3 MB per package. Names and versions are validated by regular expressions before anything is written. `packages/index.json` lists the shipped packages; `scripts/build-index.js` and `node server/ext/workshop.js --generate-index` regenerate it.

**Executables.** `Build Executables.bat` runs `build-exe/build.js`, which makes a Node.js single-executable application (the tool, the pages and the docs inside one file) for Windows x64 and for Linux x64 into `dist/`. The Windows file is not code-signed. The Linux file has not been run on a real Linux machine.

**Loader.** `loader/build.sh` compiles `loader/proxy.cpp` twice with llvm-mingw (clang) and links the Lua 5.4.9 sources in: `dinput8.dll` for 32-bit and `dinput8_x64.dll` for 64-bit. `loader/prebuilt/` holds copies of the current builds with their SHA-256 hashes, which the setup wizard and the executable use when no build output exists.

**Release.** `scripts/make-release.js` assembles the source zip, the Windows and Linux zips, the starter package and `SHA256SUMS`, and `--verify` reads every zip back (entry names, CRC-32, forbidden files).

## 5. The loader

The loader is `loader/proxy.cpp` (about 4,000 lines). It is a `dinput8.dll`: the game asks Windows for `dinput8.dll`, finds this one next to the exe first, and the proxy forwards `DirectInput8Create` and the other exports to the real system DLL (`Real()` loads it from the system directory). So nothing in the game files is changed. Deleting the DLL removes the loader completely.

### 5.1 Start-up sequence

The drawing of this sequence is `docs/img/startup-guard.svg`.

`DllMain` on attach does only quick things: install a vectored exception handler (the crash logger), compute the folders (`ForgeMods`, `ForgeMods\mods`, `forge.ini`, the boot marker), hide the intro videos if `SkipIntro=1`, apply the `Background` option, create `ForgeMods\bridge` and start a thread. The thread (`Start`) then:

1. Writes the log line "Forge loader started", writes a default `forge.ini` if there is none.
2. **Boot guard.** If `ForgeMods\forge.booting` exists and does not belong to another running copy of the same exe, the last start never got past the boot check. It logs a warning and, with `AutoSafeMode=1`, enters safe mode for this run. It then writes the marker (`pid <n> started <time>`) and starts a thread that deletes it after `BootCheckSeconds` (default 20, limited to 5 to 120) unless a crash was seen.
3. 64-bit only: resolves the engine addresses by signature scan ([5.2](#52-finding-the-engine)). If that fails: "Hooks are off; the game is unaffected."
4. 32-bit: installs the exit watcher (it logs who asked the process to end, then lets it end as normal). Presses the launcher's Play button if `SkipLauncher=1`.
5. Polls once a second until the engine's object and name tables are filled and a snapshot contains the class `DunDefPlayer`; gives up after 120 tries.
6. Finds the shared script routine, resolves hook targets, installs the detour, checks that `forge.call` is safe, then loops every 500 ms: refresh the snapshot, resolve new hook targets, and watch the mods folder.

At a normal exit the DLL removes the boot marker, so closing the game while it is starting is not mistaken for a crash.

### 5.2 Finding the engine

The game is Unreal Engine 3. The loader never links against it; it reads its memory.

**Layout.** `namespace L` in `proxy.cpp` holds the structure offsets (where a UObject keeps its class, name and outer, where a property keeps its offset, where a function keeps its code pointer). 32-bit uses fixed addresses measured on the shipped exe (no ASLR) and checks them at runtime. 64-bit finds every address by **byte signature** in the exe's code (`anchors[]`: ProcessInternal, ProcessEvent, GMalloc, GNames, GObjObjects, GErrorHist). A signature must match exactly once; the RVAs measured on the studied build are accepted only when the same signature also matches there. Some offsets (`Super`, `PropExtra`) are derived from the live reflection data. `Verify64Layout` then checks the snapshot, and the most common function code pointer found by voting over all `UFunction`s must equal the scanned `ProcessInternal`. Any mismatch turns the hooks off and leaves the game as it was (this is the log line `64-bit layout check failed`).

**Reflection snapshot.** `BuildReflection` copies the name table and the object array into a `Reflection` structure on the loader's own thread: name text, all classes, functions and properties indexed by lower-case name, and every object's name index. All of it is read through checked reads (`Rd`, `CanAccess`) so a table moving under the loader fails cleanly instead of crashing. The snapshot is rebuilt when the object count changes (at most every 10 seconds) or the name count changes (at most every 30 seconds), because each level loads more classes. Replaced snapshots are freed 15 seconds later so a game thread still reading one is safe.

### 5.3 Hooks, calls and the frame tick

```text
 game script call
      |
      v
 ProcessInternal  (first 8 bytes = jump to Thunk)
      |
      v
 Thunk: is this function PostRender / ConsoleCommand / hooked?
      |-- not hooked ---------------------------> trampoline -> original
      |-- console command a mod handles --------> done (the game never sees the line)
      '-- hooked: run forge.hook callbacks (Lua sandbox)
               |-- call:block() -> original skipped, result zeroed or set by the mod
               '-- else original (trampoline), then forge.after callbacks
```

The same flow as a drawing: `docs/img/hook-flow.svg`.

Mods hook **script functions**, not native ones. In UnrealScript every ordinary script function runs through one shared routine, `UObject::ProcessInternal`. `Detour()` redirects it:

- It checks the first 8 bytes of the routine against the expected bytes. If they differ ("the script routine is not the expected build"), hooks stay off.
- It builds a **trampoline** (the 8 saved bytes, then a jump back into the original), suspends every other thread of the process, checks that none is executing inside those 8 bytes, writes the jump to the loader's thunk in one atomic 8-byte write, flushes the instruction cache and resumes the threads. Nothing is allocated while threads are suspended (a suspended thread may hold the heap lock).

The thunk (`Thunk`) records the call in a 64-entry ring (history for crash reports), then looks the called function up in `hookMap`. A function nobody hooked goes straight to the trampoline. On 64-bit the thunk also checks the parameter frame layout: if in the first 300 script calls fewer than 285 have a real function in `FFrame.Node`, hooks switch themselves off and calls pass straight through. The map is built on the background thread (`ResolveHooks`) from the names mods asked for (`forge.hook` calls while loading), and old maps are never freed because the game may still be reading one. For a hooked function the thunk builds a `Call` box (the function's parameter frame), runs the before-hooks (`forge.hook`), then the original unless a hook called `call:block()` (the result buffer is then zeroed, or set to the value the mod returned), then the after-hooks (`forge.after`). Nested hooks are limited to a depth of 32.

Two functions have special meaning:

- `DunDefViewportClient.PostRender` is the per-frame tick: when the thunk sees it (outside any other hook) it runs the loader's `Tick` before the game's own function. Each frame the loader closes the previous frame's per-mod cost figures, runs due timers, performs a pending reload, and (with `Bridge=1`) the bridge. `forge.tick` callbacks run here.
- `Console.ConsoleCommand` carries console commands. `forge reload` is built in; other lines are looked up in the commands that mods registered with `forge.command`. A line a mod handled is not passed on, so the game never sees it.

**Calling into the game.** `forge.call` and `forge.callx` call a game function through `ProcessEvent`. They only work when `canCall` is true: on 32-bit the first bytes of `ProcessEvent` are compared with the expected prologue; on 64-bit at least 50 of the sampled objects (and a fifth of them) must have the scanned address in vtable slot 65. Otherwise the log says "Calling game functions: off (unexpected game build)".

**Objects and structs.** A Lua value for a game object (`Forge.Object`) is a small record of the address, the class, the object's name index and its slot in the global object array; before every use the loader checks that the slot still holds that address with the same class, name and slot number, so a mod holding a stale reference gets an error instead of a crash. Properties are read and written by name through the reflection data. With `Structs=1` in `forge.ini`, nested structs and dynamic arrays are available as live handles (`Forge.Struct`, `Forge.Array`) that remember the path from their owner object. These are bounded: 6 levels of nesting, 1,000,000 list items, 256 MB per list, 4M characters per text, 200,000 values converted per call, and every access is checked with `VirtualQuery` (committed memory with the right protection) before it touches memory. Vectors, rotators and linear colours stay plain tables.

### 5.4 The Lua sandbox

All mods share one Lua 5.4 state, rebuilt on every reload (`LoadMods`). What a mod gets:

- **Libraries.** Only `_G` base functions, `string`, `table`, `math`, `utf8`, `coroutine`, and from `os` only `time`, `clock` and `date`. `dofile`, `loadfile`, `load` and `collectgarbage` are removed; there is no `io`, `package`, `require` or `debug`. Mod chunks are loaded as text only.
- **Time.** Every hook, command or timer callback gets 0.1 seconds of **CPU** time of the game thread (loading a mod gets 1 second). A count hook fires every 20,000 Lua instructions and stops the call with "the mod ran too long (stopped)" only if the thread really used its budget in CPU time, or after 20 times the budget in wall time. (CPU time, not wall time, because a second game window on the same PC often deschedules the thread in the middle of a call.)
- **Memory.** The Lua heap is capped at 96 MB by a custom allocator.
- **Errors.** An error in a callback is logged with the mod's name and counted. A hook that raises 20 errors is switched off for the rest of the run. The last 40 errors are kept for the status files.
- **Files.** Mods cannot open files. `forge.store` / `forge.recall` keep named data in `ForgeMods\data\<mod>-<name>.lua`. `forge.settings` keeps options in `ForgeMods\settings.ini` (shared safely between the two game builds with a mutex). `forge.fs` reaches exactly five folders: `replays` (read, write, list, remove), `waves` (read, list), `bosses` and `heroes` (data files, read, write, list, remove, never executed), and `bridge`, where a mod may write only `perf`, `selftest` and `mp` and read only `modset`. Names may use letters, digits, `-` and `_`; sizes are capped.
- **API surface.** `forge.log`, `hook`, `after`, `command`, `tick`, `all`, `find`, `call`, `callx`, `timer`, `every`, `cancel`, `time`, `store`, `recall`, `describe`, `netdriver`, `cursor`, plus the `forge.settings`, `forge.fs`, `forge.perf`, `forge.mods` and `forge.guard` tables. The full list with descriptions is generated from the source into [the API reference](api-reference.md).

Mods load in the order the file system lists the files (alphabetical on NTFS). Registering hooks, commands and ticks is only allowed while a file loads, not later inside a callback.

### 5.5 Per-mod cost

Every Lua call is timed with the performance counter and charged to its owner (`CallLua`, nested calls subtract from their parent). `forge.perf` exposes the sums, maxima, call counts, errors and (for the HUD mods) canvas draw calls. The `perfprobe.lua` mod writes them once a second to `ForgeMods\bridge\perf.json` when the bridge is on, and `server/ext/perf.js` shows them on the Profiler page after clamping every field.

### 5.6 The test bridge

With `Bridge=1` in `forge.ini`, `RunBridge` runs from the frame tick at most every 250 ms. It lists `ForgeMods\bridge\*.lua`, reads and **deletes** each request, runs it on the game thread with a 1 second budget as the pseudo-mod `bridge`, and writes the printed output and returned values to `<name>.out` (through `<name>.tmp` and a rename, so a reader never sees half a file). Errors come back as a line starting `ERROR:`. The bridge executes arbitrary Lua with the same sandbox as mods, so it is **off by default** and only the local tool should ever write there. The Dashboard sends a fixed whitelist of scripts; Dev tools offers a console for it.

Because the bridge is serviced by the game's own frame tick, it answers as long as the game is ticking. Measured on the development PC: a running game keeps ticking at about 60 frames per second and keeps answering behind other windows, even in exclusive fullscreen with the window minimised (`research/limits/background-tick.md`). What can wait is only the **start** of a second game window ([5.8](#58-the-background-option)).

### 5.7 Crash logging, crash reports and the crash guard

- **Crash logger.** The vectored exception handler logs fatal exception codes (access violation, stack overflow, illegal instruction and several more, among them divide by zero, heap corruption and stack buffer overrun) with the address, the module and register values, at most 20 times, and notes the first 12 C++ throws with a short call chain. It then lets the exception continue; it never swallows one.
- **Crash report.** `WriteCrashReport` writes `ForgeMods\crash-<time>.txt`, at most three per run: what happened, whether mod Lua code was running and which mod and callback, the last game functions that ran (a 64-entry trace ring), the last game function a mod called, and the end of the log. All reads are safe reads.
- **Crash guard.** State is in `ForgeMods\crashguard.json`. When the previous start left `forge.booting` behind and a crash report exists that was written after that start, the mod named in the report is switched off for following runs. If no mod code was involved, the newest mod file changed since the last good start is blamed. When it has to guess by file time, it never picks `crashguard`, `forgemenu` or a mod that is already off. Its limits are settings (`enabled`, `max_disabled`, `retry_on_edit`). `crashguard restore <mod>` in the console allows a mod again; editing a mod file can retry it automatically.
- **Safe mode.** `SafeMode=1` (or the automatic variant) loads no mods; the crash logger stays on. `forge reload` after switching it off loads the mods again.

### 5.8 The Background option

The game's default exclusive fullscreen makes a second game window hang at the splash while another window is in front: the new process loops on `D3DERR_DEVICELOST` until its window gets the foreground. `Background=1` in `forge.ini` makes `ApplyBackgroundMode` change the single line `bBorderless=False` to `True` in `Documents\Dungeon Defenders\Config\UDKCDTSettings.ini` before the engine reads it (a `-borderless` command line does not work: the engine reads the setting too early). The old value is remembered in `Config\forge.borderless.orig`; the next start with `Background=0` puts the line back and deletes the marker. Only that one line is edited, through a temporary file and a replace. The ini is shared, so both builds become borderless together.

### 5.9 The network driver switch

The engine keeps one global flag that selects the Steamworks net driver, which a copy of the game without Steam cannot serve (hosting opened no port, joining said "Error initializing network layer."). `forge.netdriver("ip")` finds that flag by its code pattern (a compare of a flag next to a reference to the string `engine-ini:Engine.Engine.NetworkDevice`, with a different instruction pattern on 32-bit and 64-bit; the candidate with the most code sites inside the exe wins), and writes 0 to it so the engine uses `IpDrv.TcpNetDriver` (UDP, port 7777). `forge.netdriver("steam")` puts the default back; `forge.netdriver()` reads it. The `forgejoin` mod applies the `netdriver` setting at start (default `ip`). The disassembly and measurements are in `research/multiplayer/NOTES.md`.

### 5.10 Other start-up options

`SkipLauncher=1` presses the launcher's Play button for you (the launcher itself is not touched). `SkipIntro=1` renames `UDKGame\Movies\Logo.mp4`, `UE3_logo.mp4` and `Cinematic0.mp4` to `*.mp4.forge` while the game starts and puts them back once the menu is up, at exit and on a crash; a named mutex makes only the first running copy do this. `CrashTest=1` unlocks `forge.crashtest()` for testing the report.

## 6. Tests

| Kind | Where | How it runs |
|---|---|---|
| Tool and pages | `tests/*-tests.js` | `node tests/<suite>.js <work dir>`; each builds a fake game tree under the work dir and never touches the real game; `tests/all.js` runs every suite |
| Loader | `loader/tests/` | `bash loader/tests/run_tests.sh` builds the DLLs and test programs with llvm-mingw: anchor signatures against the exe on disk, the 64-bit detour stub, struct and list marshalling against **synthetic engine memory** (the loader is compiled with `FORGE_TEST`, which turns the engine addresses into variables), settings, safe mode, `forge.fs`, the crash guard |
| Lua logic | `tests/lua/*.lua`, run by `forgenet-tests.js`, `content-tests.js` | need a plain Lua 5.4 interpreter (`LUA_EXE`, `loader/build/test/lua.exe` or `lua` on `PATH`); skipped without one |
| In the real game | `tests/smoke/`, bridge scripts | manual; the game must be running; read the test bridge notes in `MODDING.md` first and restore saves and `forge.ini` afterwards |
| Documentation | `tests/docs-tests.js`, `node docs/build-docs.js --check` | markdown renderer, API extraction from `proxy.cpp`, cookbook syntax, link and anchor checks |
| Repo files | `node assets/check-links.js` | README and community files, issue forms, SVG well-formedness |

CI (`.github/workflows/ci.yml`) runs the suites that need no game files on Windows and Linux, the link check, a dry-run release and the docs build. The full suite needs the game's data and only runs where a maintainer provides it. `PROJECT_STATUS.md` and `docs/feature-matrix.md` say honestly what was verified in the real game and what only ran offline.

## 7. Design decisions worth knowing

- **Files, not sockets, between the tool and the game.** The loader has no server. That keeps the game's attack surface small and the failure modes simple (a missing file, not a dropped connection).
- **Hot reload over restart.** Mods are plain text with a timestamp check, so editing a mod is a save and a few hundred milliseconds.
- **One source for both builds.** The two game builds differ in layout, not in behaviour; the `#ifdef _WIN64` blocks are the only divergence and everything else is shared.
- **Fail closed.** Anything the loader does not recognise (a different exe, a changed routine, a mismatched layout) switches hooks off and leaves the game exactly as it was.
- **Back up, then write, then verify.** Every write into the game folder or a save goes through a backup, an atomic replace and, for saves, a read-back.
- **No game content in the repository.** Mods and data files describe changes; they never contain game assets.
