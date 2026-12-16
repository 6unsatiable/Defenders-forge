# Contributing guide

This is the long version of `CONTRIBUTING.md` in the tool folder. It covers setting up, running the tests, the code style, how to add a page, an extension route, a mod, a cookbook example or a documentation page, what a pull request needs, and how to study the game safely. For how the parts fit together read [Architecture](architecture.md) first.

Defender's Forge is an unofficial fan project, not affiliated with or endorsed by Trendy Entertainment. Contributions follow the rules in [section 8](#8-licensing-and-what-is-never-accepted).

## 1. Set up

You need **Node.js 22 or newer**. There are no npm packages to install: run everything straight from the repository.

| To work on | You also need |
|---|---|
| Documents, pages, extensions, most tests | nothing else; the tests build fake game trees |
| The editor against real data | your own copy of Dungeon Defenders; start the tool inside the game folder (`ModTool` sits next to `UDKGame`) or point `DD_GAME` at it |
| Lua mods | the game, to see them run; a Lua 5.4 interpreter (`LUA_EXE`) for the offline Lua tests |
| The loader (`loader/proxy.cpp`) | [llvm-mingw](https://github.com/mstorsjo/llvm-mingw), the Lua 5.4.9 sources, a bash shell. `loader/build.sh` looks in `$HOME/tools/llvm-mingw-20261202-ucrt-x86_64` and `$HOME/tools/lua-5.4.9/src`; set `LLVM_MINGW` and `LUA_SRC` to use other folders |
| The executables | the official Linux `node` binary and `postject`, see `Build Executables.bat` and `build-exe/build.js --dry-run` |

Run the tool: `node server/server.js` (or **Start Mod Tool.bat**) and open `http://localhost:8777`. Another port: `--port 8790` or `$env:PORT = 8790`. The server needs the game's `Startup_INT.upk`; without the game, work on a scratch tree (the test suites show how: they create a fake `UDKGame` folder under the work directory).

Keep your work directory **outside the game folder**. Some runners (the docs tests, for one) refuse a work directory inside `Dungeon Defenders`.

## 2. Run the tests

```powershell
# one suite, on its own fake tree
node tests/docs-tests.js C:\work\forge\docs

# everything (about 37 suites)
node tests/all.js C:\work\forge\all

# links, issue forms, SVG files
node assets/check-links.js

# the documentation site, with link and anchor checks
node docs/build-docs.js --check --out C:\work\forge\site
```

What to run for what you changed:

| You changed | Run |
|---|---|
| a page in `web/` | `node tests/web-nav-tests.js`, the suite of the page's feature, and look at it in a browser at 375 px and full width |
| a file in `server/` or `server/ext/` | the suite named after it (`workshop-tests.js`, `settings-tests.js` and so on) |
| a mod | the Lua logic tests (`content-tests.js`, `forgenet-tests.js`) if it has one, then play it; see section 4 |
| the loader | `bash loader/tests/run_tests.sh` (builds and runs the C++ tests against synthetic engine memory for both layouts) |
| documentation | `node tests/docs-tests.js <work dir>` and `node docs/build-docs.js --check` |

Some suites start a server and need a free port; `tests/all.js` gives each its own. `forgenet-tests.js` and `content-tests.js` print `SKIPPED` without a Lua 5.4 interpreter, which is fine for CI but not for a change to Lua logic.

Tests that need the game running (`tests/smoke/`, bridge scripts) are manual. Read the test bridge section of `MODDING.md` first, and afterwards restore saves and `forge.ini` (`Bridge=0`, `Structs=1`). Never launch the game from an automated test that other people will run.

## 3. Code style

**JavaScript (server, tools, tests, page scripts)**
- `'use strict'` first, plain Node.js with no dependencies, CommonJS (`require`).
- Two-space indent, single quotes, semicolons, `const` by default. Keep CRLF in files that already use it; do not reformat a file you are only touching.
- Start a module with a comment that says what it is for, which routes it answers and what it never does. The existing extensions are the model.
- Constants for limits at the top (`MAX_FILE`, `LIMITS`); clamp every number that comes from a request or a file; never trust a file that a game or another tool wrote.
- Write files with `server/safe.js` (`write` and `copy` go through a temporary file and a rename). A damaged JSON file is kept aside and reported (`readJson`), not silently replaced.
- Anything that becomes a path is validated against a pattern (letters, digits, `-`, `_`) or against the real directory listing; it is never joined from input.
- Anything that writes into the game folder or a save: back up first (`data/save-backups`, `data/backup`), refuse while the game runs, and read back what you wrote.
- Comments explain why, not what. No commented-out code.

**Pages**
- A page needs `style.css` and `/nav.js`; use the components in [the design system](design-system.md) and the `--` tokens, never raw hex colours or new fonts.
- Never use `innerHTML` with data from files, packages, saves or the network; use `textContent` or build elements.
- Every control has an accessible name, focus is visible, and the page works at 375 px and with `prefers-reduced-motion`.
- Nothing is sent over the network unless a button the user pressed says so.

**Lua mods**
- One file, ASCII, a comment header that says what it does and which settings and commands it adds.
- Register `forge.hook`, `forge.command`, `forge.tick` when the file loads, not later inside a callback.
- Declare options with `forge.settings.declare` so they appear on the Settings page and in the in-game menu, with a default and a label.
- Wrap anything that can fail on a missing object in `pcall`; one error in a hook counts towards the 20 that switch the hook off.
- Keep a callback far below 0.1 seconds of CPU. Spread work over frames with `forge.every`; do not call `forge.all` in a loop.
- Identify game objects with `==` or `obj:id()`, never by comparing `obj:path()`: the path is the same for every player.
- Keep the 32-bit and 64-bit copies of a mod identical.

**C++ (loader)**
- One source file for both builds. A difference between 32 and 64-bit goes inside `#ifdef _WIN64`, with a comment on what was measured.
- Every read of game memory goes through the checked helpers (`R<>`, `Rd`, `CanAccess`). A guess about the engine layout needs a runtime check that turns hooks off if it is wrong.
- Log what you decide (`Log(...)`); a silent fallback is a bug report waiting to happen.
- Add or extend a test in `loader/tests/`, and rebuild `loader/prebuilt/` with its hashes only in a change that is about the loader.

## 4. Add something

### A page

1. Create `web/<name>.html` with `<link rel="stylesheet" href="style.css">`, `<script src="/nav.js" defer></script>`, `<html lang="en">` and a viewport tag, and `web/<name>-page.js` for its logic.
2. Add one line to `PAGES` in `web/nav.js`: `['/name.html', 'Label', 'one-line description', 'Edit' | 'Mods' | 'Play' | 'Care']`. The label stays under 20 characters.
3. Add the route for its data as an extension (below) rather than in `server.js`.
4. Run `node tests/web-nav-tests.js`, then open the page: console without errors, 375 px, dark theme, keyboard only. [Editor UI QA](ui-qa.md) lists what was checked on every existing page.
5. Add a guide section or a docs page, and a row in `docs/feature-matrix.md` that says honestly what was verified.

### An extension route

1. Create `server/ext/<name>.js` exporting `(ctx) => ({ get(path, query, req), post(path, body) })`. Return an object to answer, `undefined` to pass.
2. Under `/api/<name>`. A `post` that changes the game folder checks `ctx.gameRunning()` and refuses with a clear message.
3. Validate and clamp everything. Write only through the backup path.
4. Write `tests/<name>-tests.js` that builds its own fake tree and takes the work directory as its first argument. Do not edit `tests/all.js` yourself in a parallel change; tell the maintainer the line to add: `['<name> tests', [t('<name>-tests.js'), path.join(work, '<name>')]]`.

### A mod

1. Write `<name>.lua` in `Binaries/Win32/ForgeMods/mods/` and copy it to `Binaries/Win64/ForgeMods/mods/`. Start from the [tutorial](tutorial-first-mod.md) and an example in the [cookbook](cookbook.md).
2. Test it in the game and keep the evidence: which build, what you did, what the log said. `forge.log` after `forge reload` must show `Mod <name> loaded` and no error.
3. Run the **Workshop** page's compatibility check on it, and the self-test (`selftest` in the console) if the mod touches shared helpers.
4. Document it: a section in `MODDING.md` and a line in the feature matrix with status (`verified in game`, `offline only`, `untested`).
5. To ship it in the starter package, export it from the **Mods** page and tell a maintainer; the starter package, `packages/index.json` and `docs/site-index` are regenerated together.

Mod rules for submissions are in `CONTRIBUTING.md`.

### A cookbook example

Add `docs/cookbook/<name>.lua` (lower-case letters, digits, `-`) that starts with these four comment lines, then the code:

```lua
-- Title: Hello, console command
-- Level: beginner
-- What it does: adds a console command (F1). Type "hello Bob" and read the line in forge.log.
-- Uses: forge.command, forge.log
```

Use only `forge.*` names that exist in the [API reference](api-reference.md); `tests/docs-tests.js` fails on an unknown one and checks the syntax. Run `node docs/build-docs.js` to regenerate `docs/cookbook.md`.

### A documentation page

1. Create `docs/<slug>.md` (lower-case letters, digits, `-`) with one `#` title.
2. Register it in `GROUPS` in `docs/build-docs.js`; `tests/docs-tests.js` fails for a page that is in no sidebar group.
3. Link to other pages as `other-page.md` or `other-page.md#heading`. A link to a file outside `docs/` does not work on the site: write the file name in code style instead.
4. Run `node docs/build-docs.js --check`. `api-reference.md` and `cookbook.md` are generated; edit their sources (`loader/proxy.cpp` strings and `docs/apilib.js` descriptions, `docs/cookbook/*.lua`).
5. Keep the unofficial-project disclaimer wherever the page describes the project as a whole. Say what you verified and what you did not.

### Another game language

The editor itself is English. The item names it shows come from the game's localisation files. The tool reads `UDKGame/Localization/<LANG>` and `Startup_<LANG>.upk`; `DD_LANG` (default `INT`) chooses `<LANG>`. To try another language, set `DD_LANG` before starting the tool and check that both the package and the localisation folder exist. This is how the code is written; only `INT` was used in testing.

## 5. Pull request checklist

The repository's PR template is the short form. In full:

- [ ] It does one thing, and the description says what and why. Link the issue (`Fixes #123`).
- [ ] The relevant tests pass, and you say which you ran. New behaviour has a test; a bug fix has a test that failed before.
- [ ] `node assets/check-links.js` and `node docs/build-docs.js --check` pass when you touched docs, README or community files.
- [ ] No npm dependency, no network access that the user did not switch on, no telemetry.
- [ ] New write routes refuse while the game runs, validate names, back up first.
- [ ] New options are configurable in the UI, with a default and a reset.
- [ ] Docs updated; `docs/feature-matrix.md` says what is verified in the game.
- [ ] The PR states clearly **what you did not test** (build 32 or 64, multiplayer, a real network, Linux).
- [ ] No game files, saves, keys, personal paths, `forge.log` or launcher and copy-protection files in the diff. Any new artwork is original.
- [ ] Screenshots, if any, use demo data only.

## 6. Review expectations

- This is a volunteer project and there is no promised response time. A polite ping on a pull request that has gone quiet is welcome.
- Review is about the change: correctness, safety for saves and the game folder, tests, accuracy of documentation. Style nits are marked as such and do not block.
- Claims are reviewed like code. "Works in the game" needs the build and what you did. "Offline only" is fine and is written down as such.
- Expect to be asked to split a large change, to add a test, or to cut a feature that cannot be verified. That is not a rejection.
- The loader gets the closest look: a change to `proxy.cpp` needs a reason, a test, and a description of what happens on a game build it does not recognise (it must fail closed).
- Be kind to each other; the [Code of Conduct](https://github.com/6unsatiable/Defenders-forge/blob/main/CODE_OF_CONDUCT.md) applies in issues, pull requests and discussions.

## 7. Study the game safely

Reverse engineering is how this project learned what the game's save format, script functions and network driver do. Do it so that others can repeat it and nobody gets hurt.

**Work on copies.** Study a copy of the game folder when you can. Back up `DunDefHeroes.dun` and the game's `Config` before any experiment. Never study with a hero you care about.

**Read first, change later.** Prefer reading memory and files over writing them. `forge.describe(objOrClass)` lists a class's functions and properties from the engine's own reflection data. A change to memory belongs in a mod or a loader feature with a check that turns it off if the layout is not what you measured.

**Leave other people's systems alone.** Do not attach a debugger or a patch to anything online, do not test against servers you do not run, and do not touch anti-cheat, license, launcher or copy-protection code (see section 8).

**Write a notebook.** Findings go to `research/<topic>/NOTES.md` (one folder per topic; small helper scripts in `research/<topic>/scripts/`). The convention the existing notebooks follow:

1. A title with the date and the goal in one sentence, then the **result** in one sentence.
2. **Hypotheses in the order tested**, each marked `VERIFIED`, `REFUTED`, `HYPOTHESIS` or `partly true`, with the evidence under it (the command, the log line, the number).
3. Names, addresses, byte patterns and short disassembly lines are fine when they are needed to repeat the finding. **Do not paste game assets, long code dumps or decompiled script bodies.** Say where to look and how to extract it.
4. The game build (32 or 64-bit, the exe's timestamp or size), the loader version, and what you did **not** verify.
5. A proposed change goes in `research/<topic>/proposed/` as a patch note with an offline test; it moves into `loader/` or a mod only when someone applies and verifies it.

A finding that changes what the project claims also updates `PROJECT_STATUS.md` and `docs/feature-matrix.md`.

## 8. Licensing and what is never accepted

**Your contribution is MIT.** By opening a pull request you agree that your contribution is licensed under the MIT license of this repository (`LICENSE`). Only submit work you wrote or have the right to submit under that license. The loader embeds Lua 5.4 (MIT); keep its notice when you ship binaries. The Windows executable embeds Node.js (MIT). The copyright line reads "Defender's Forge contributors".

**No game content.** Never commit anything from the game: no `.upk` packages, textures, meshes, sounds, movies, saves, decompiled or dumped script bodies, no screenshots of item icons used as art. Mods and data files describe changes, they do not contain game assets. Art in this repository is original to the project.

**No DRM or crack changes.** The project does not crack, unlock or patch the game's copy protection, launcher, license or anti-cheat, and does not help others do so. A pull request that changes, bypasses or works around them is closed without review, whatever the reason. You need your own legitimate copy of the game. The optional `SkipLauncher` setting only presses the launcher's own Play button for the user; it is not a bypass.

**No harm.** No code that sends data away without a user action, reads other programs' data, runs programs, or weakens the sandbox that mods run in.

If you are unsure whether something is acceptable, ask in an issue before you write it.
