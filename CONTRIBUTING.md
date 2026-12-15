# Contributing to Defender's Forge

Defender's Forge is a mod tool for Dungeon Defenders (the first game): a web editor (Node.js, no npm dependencies) and an in-game
Lua mod loader (a `dinput8.dll` proxy written in C++).

## License
MIT (see `LICENSE`). The loader embeds Lua 5.4 (MIT; keep its notice when shipping binaries) and the executables embed Node.js (MIT).
The copyright line reads "Defender's Forge contributors"; change it if you want your own name there.

## What must never be committed
Nothing from the game: no `.upk` files, textures, models, saves, decompiled code, and none of the launcher / copy-protection files.
`.gitignore` already excludes `data/`, `dist/`, `loader/build/` (except `baseline/`; `loader/prebuilt/` is tracked) and generated docs. Do not commit saves or
`forge.log` (they can contain your Steam id or personal paths).

## Layout
| Folder | What |
|---|---|
| `server/` | the tool server (`server.js`) and libraries; `server/ext/*.js` are extensions (see below) |
| `web/` | static pages, flat folder, served by file name |
| `loader/` | `proxy.cpp`, build script, loader tests |
| `docs/` | user documentation (Markdown), see `docs/index.md` |
| `packages/` | shipped `.forgemod` packages and `index.json` |
| `tests/` | offline tests; `tests/all.js` runs them all |
| `build-exe/` | single-executable build |

Lua mods live in the game folder (`Binaries/Win32|Win64/ForgeMods/mods`); keep both builds identical for shareable mods.

## Extensions
A file `server/ext/<name>.js` exports `(ctx) => ({ get(path, query, req), post(path, body) })`. Return an object to answer, or
`undefined` to pass. For a raw response return `{__raw:true, body, type}`. `ctx` has `game, data, root, gameRunning, builds, mods,
packs, saves, pkg, port`. Add a page in `web/` and a nav link in the top bar of `web/index.html` and the other pages.

## Rules for changes
- Plain Node.js (22+), no npm dependencies. Keep CRLF in files that already use it.
- Anything that writes to the game folder or saves must back up first (`data/save-backups`, `data/backup`) and refuse while the game runs.
- Never touch DRM or launcher files. Never send data over the network unless the user switched it on.
- Validate every name that becomes a path. Pages must not use `innerHTML` with data from files or packages.
- Add tests for what you build and register the file in `tests/all.js`.

## Running the tests
```
node tests/all.js <empty work dir outside the game folder>
```
Each suite works on a fake tree under the work dir and does not touch the real game. `forgenet-tests.js` needs a Lua 5.4 interpreter
(`LUA_EXE`, `loader/build/test/lua.exe` or `lua` on PATH) and is skipped without one. Loader tests: `loader/tests/run_tests.sh`.
Tests that need the game running (`tests/smoke`, bridge scripts) are manual; read `MODDING.md` (Test bridge) first and restore saves
and `forge.ini` afterwards (`Bridge=0`, `Structs=1`).

## Building
Loader: `loader/build.sh all`. Executables: `Build Executables.bat`. Docs site: `node docs/build-docs.js`.
Packages: export from the Mods page or `server/modpack.js`, then `node server/ext/workshop.js --generate-index`.

## Reporting bugs
Use the Dev tools page, "Bug report", to bundle the log and settings without saves, and state clearly what you verified in the game.
