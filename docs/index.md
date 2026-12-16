# Defender's Forge documentation

> Unofficial fan project, not affiliated with or endorsed by Trendy Entertainment. You need your own legitimate copy of the game; this tool ships no game files and makes no crack or DRM changes. Project overview with pictures: the repository `README.md`.

Defender's Forge is a mod tool for **Dungeon Defenders** (the first game). It has two halves:

* **The editor**, a web page that runs on your PC (`http://localhost:8777`). It edits items, pets, armour, heroes and
  game rules, your own save, your Lua mods and your custom missions.
* **The loader**, a small `dinput8.dll` the game loads at startup. It runs Lua mods (`.lua` files) inside the game,
  and they reload while the game is running.

## Where to start

| I want to... | Read |
|---|---|
| Install and open the tool | [Getting started](getting-started.md) |
| Change item stats, colours, heroes | [Item and hero editor](guide-editor.md) |
| Edit my own heroes and items, give myself loot | [My items (save editor)](guide-save.md) |
| Install, switch and write Lua mods, share packages | [Mods page](guide-mods.md) |
| Add my own missions | [Missions](guide-missions.md) |
| Change things while the game runs | [Live editing and game rules](guide-live.md) |
| Write my first mod | [Writing Lua mods](lua-api.md) and the [Cookbook](cookbook.md) |
| Look up a function | [API reference](api-reference.md) |
| See what every feature does and how it was checked | [Feature matrix](feature-matrix.md) |
| Play multiplayer with mods (host, join, what works) | [Multiplayer](multiplayer.md) |
| Fix a problem | [Troubleshooting](troubleshooting.md) |
| Use the Workshop, Builds, Dashboard, Dev tools and History pages | `MODDING.md` sections of the same names (in the tool folder) |

## Safety in one paragraph

The tool backs up everything it changes (game data in `ModTool\data\backup`, saves in `ModTool\data\save-backups`,
replaced mods in `mods-removed`), refuses to write while the game is running, and never touches the launcher or
copy-protection files. Mods run in a sandbox: no files, no programs, a 0.1 second budget per hook. If the loader does
not recognise your game build it turns itself off. Playing online with modded files can desync or get you removed.

## About this documentation

The same pages are available in the editor (**Docs** in the top bar, with search and reading settings) and as a static
site: run `node docs/build-docs.js` and open `docs/site/index.html`. The API reference and the cookbook are generated:
the API from the function tables in `loader/proxy.cpp`, the cookbook from the `.lua` files in `docs/cookbook/`.

## Project documents (in the tool folder, for the GitHub setup)

| File | What |
|---|---|
| `README.txt` | install and everyday use |
| `MODDING.md` | the full Lua API, loader behaviour, loot / boss / dashboard / workshop details, test bridge |
| `PROJECT_STATUS.md` | what is built, what is verified in the game, what is not |
| `CHANGELOG.md` | changes per version (current: see `VERSION`) |
| `CONTRIBUTING.md` | layout, extension API, rules, how to run the tests, license (MIT) |
| `docs/` | these user guides (also in the editor under **Docs**) |
