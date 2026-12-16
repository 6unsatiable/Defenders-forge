# Contributing to Defender's Forge

Thank you for wanting to help. Defender's Forge is an unofficial fan mod tool for Dungeon Defenders (the first game): a web editor (Node.js, no npm dependencies) and an in-game Lua mod loader (a `dinput8.dll` proxy written in C++). It is not affiliated with or endorsed by Trendy Entertainment.

This page is the short version. The full guide, with how to add a page, an extension route, a mod or a doc page, the pull request checklist, review expectations and how to study the game safely, is [docs/contributing-guide.md](docs/contributing-guide.md). How the parts fit together: [docs/architecture.md](docs/architecture.md). What is planned and what is not: [docs/roadmap.md](docs/roadmap.md).

## Ways to help
- **Try it and report.** A bug report that says the game build (32 or 64-bit), what you did and the end of `ForgeMods\forge.log` is worth a lot. The **Dev tools** page, "Bug report", bundles the log and settings without saves.
- **Share a mod, a map or a package.** See [docs/community.md](docs/community.md) and the *Mod submission* issue form.
- **Improve the docs.** Wrong, unclear or missing: fix it, and say what you verified.
- **Fix a bug or build a feature.** Look for issues labelled `good first issue` or `help wanted`. For anything bigger than a fix, open an issue first.
- **Verify.** `docs/feature-matrix.md` and `PROJECT_STATUS.md` list what was never tested in the real game (a real network, three or more players, the Linux build, 32-bit for some mods). A careful test report is a contribution.

## License
MIT (see `LICENSE`). By opening a pull request you agree that your contribution is licensed under the MIT license of this repository, and that it is your own work or you have the right to submit it under that license. The loader embeds Lua 5.4 (MIT; keep its notice when shipping binaries) and the executables embed Node.js (MIT). The copyright line reads "Defender's Forge contributors"; change it if you want your own name there.

## What must never be committed or proposed
- **Nothing from the game:** no `.upk` files, textures, models, sounds, movies, saves, decompiled or dumped script bodies. `.gitignore` already excludes `data/`, `dist/`, `loader/build/` (except `baseline/`; `loader/prebuilt/` is tracked) and the generated docs site. Do not commit saves or `forge.log` (they can contain your Steam id or personal paths).
- **No DRM, launcher, license or anti-cheat changes.** The project does not crack, unlock or work around them, and a pull request that does is closed without review. You need your own legitimate copy of the game.
- **No hidden network use.** Nothing is sent anywhere unless the user switched it on and pressed a button.
- **No game art as project art.** New artwork is original.

## Mod rules (for the Mod submission form and the starter package)
A mod is accepted when a maintainer has tried it and:
1. It is one `.lua` file (or a `.forgemod` package you host yourself) with a comment header that says what it does, its commands and its settings.
2. It uses only the `forge.*` API (see [docs/api-reference.md](docs/api-reference.md)) and passes the **Workshop** page's compatibility check; it needs no change to the loader.
3. It registers hooks, commands and ticks when the file loads, declares its options with `forge.settings.declare`, and keeps every callback far below the 0.1 second CPU limit.
4. It contains no game assets, no obfuscated code and nothing that reads or writes outside what the sandbox allows.
5. It says which game builds it was tested on (32 and/or 64-bit), whether it works in multiplayer, and anything that makes it unsafe for a save (for example a mod that gives items).
6. You wrote it, or the author's license allows you to share it, and you give it under MIT or a license no stricter than MIT. The author's name goes in the header.

## Layout
| Folder | What |
|---|---|
| `server/` | the tool server (`server.js`) and libraries; `server/ext/*.js` are extensions (see below) |
| `web/` | static pages, flat folder, served by file name |
| `loader/` | `proxy.cpp`, build script, loader tests, `prebuilt/` DLLs |
| `docs/` | user and developer documentation (Markdown), see `docs/index.md` |
| `packages/` | shipped `.forgemod` packages and `index.json` |
| `tests/` | offline tests; `tests/all.js` runs them all |
| `research/` | reverse engineering notebooks, one folder per topic with a `NOTES.md` |
| `build-exe/`, `scripts/` | single-executable build, release and index scripts |

Lua mods live in the game folder (`Binaries/Win32|Win64/ForgeMods/mods`); keep both builds identical for shareable mods.

## Extensions
A file `server/ext/<name>.js` exports `(ctx) => ({ get(path, query, req), post(path, body) })`. Return an object to answer, or `undefined` to pass. For a raw response return `{__raw:true, body, type}`. `ctx` has `game, data, root, gameRunning, builds, mods, packs, saves, pkg, port`. Add a page in `web/` and one line in `PAGES` in `web/nav.js`.

## Rules for changes
- Plain Node.js (22+), no npm dependencies. Keep CRLF in files that already use it.
- Anything that writes to the game folder or saves must back up first (`data/save-backups`, `data/backup`) and refuse while the game runs.
- Validate every name that becomes a path. Pages must not use `innerHTML` with data from files or packages.
- Add tests for what you build. Tell the maintainer the line for `tests/all.js` (or add it yourself if you are the only one changing it).
- The loader must fail closed: a game build it does not recognise turns the hooks off and leaves the game untouched.
- Say in your pull request what you did **not** test.

## Running the tests
```
node tests/all.js <empty work dir outside the game folder>
```
Each suite works on a fake tree under the work dir and does not touch the real game. `forgenet-tests.js` and `content-tests.js` need a Lua 5.4 interpreter (`LUA_EXE`, `loader/build/test/lua.exe` or `lua` on PATH) and are skipped without one. Loader tests: `bash loader/tests/run_tests.sh`. Tests that need the game running (`tests/smoke`, bridge scripts) are manual; read `MODDING.md` (Test bridge) first and restore saves and `forge.ini` afterwards (`Bridge=0`, `Structs=1`).

## Building
Loader: `loader/build.sh all`. Executables: `Build Executables.bat`. Docs site: `node docs/build-docs.js`. Packages: export from the Mods page or `server/modpack.js`, then `node server/ext/workshop.js --generate-index`.

## Reporting bugs and security problems
Use the issue forms. Please do not file vulnerabilities as public issues: see [SECURITY.md](SECURITY.md). Everybody taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
