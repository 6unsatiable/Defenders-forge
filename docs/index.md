# Defender's Forge documentation

> Unofficial fan project, not affiliated with or endorsed by Trendy Entertainment. You need your own legitimate copy of the game; this tool ships no game files and makes no crack or DRM changes. Project overview with pictures: the repository `README.md`.

Defender's Forge is a mod tool for **Dungeon Defenders** (the first game). It has two halves:

* **The editor**, a web page that runs on your PC (`http://localhost:8777`). It edits items, pets, armour, heroes and game rules, your own save, your Lua mods, your custom missions, waves and maps.
* **The loader**, a small `dinput8.dll` the game loads at startup. It runs Lua mods (`.lua` files) inside the game, and they reload while the game is running.

## Start here

| I want to... | Read |
|---|---|
| Install the tool and the loader | [Install](install.md) |
| Open the tool and start the game with mods for the first time | [First run](getting-started.md) |
| Write a mod right now | [Your first mod in 10 minutes](tutorial-first-mod.md) |
| Build a level and play it | [Your first map](tutorial-first-map.md) |
| Play with a friend | [Host a game with a friend](tutorial-host-with-friend.md) |
| Add my own items and art | [Add your own items and art](tutorial-items-art.md) |
| Fix a problem | [Troubleshooting](troubleshooting.md) and the [FAQ](faq.md) |

## Guides

| Page | What it covers |
|---|---|
| [Item and hero editor](guide-editor.md) | the main page: item and hero properties, applying and restoring |
| [My items (save editor)](guide-save.md) | your own heroes and items, give yourself loot, 32/64-bit sync |
| [Mods page](guide-mods.md) | install, switch and share Lua mods and packages |
| [Live editing and game rules](guide-live.md) | change things while the game runs |
| [Missions](guide-missions.md) | add your own missions |
| [Level editor](level-editor.md) and [map file format](maps-schema.md) | draw and build new maps |
| [Wave editor](guide-waves.md) | design what comes in each wave |
| [Custom assets and art](custom-assets.md) | your own meshes and textures |
| [Multiplayer and Easy connect](multiplayer.md) | invite codes, compatibility check, tunnel |
| [Perks, run modifiers and modes](guide-perks-runmods.md) | the progression mods |
| [Linux and Wine](linux-wine.md) | what runs there |

## Modding reference

| Page | What it covers |
|---|---|
| [Writing Lua mods](lua-api.md) | the shape of a mod, hooks, objects, timers, limits |
| [Settings](ref-settings.md) | `forge.settings`, the Settings page |
| [In-game menu and key bindings](ref-menu.md) | add pages and hotkeys |
| [Events and hooks](ref-events.md) | hook names that work, run events |
| [API reference](api-reference.md) | every function (generated from the loader source) |
| [Cookbook](cookbook.md) | small mods to copy |

## Safety in one paragraph

The tool backs up everything it changes (game data in `ModTool\data\backup`, saves in `ModTool\data\save-backups`, replaced mods in `mods-removed`), refuses to write while the game is running, and never touches the launcher or copy-protection files. Mods run in a sandbox: no files, no programs, a 0.1 second budget per hook. If the loader does not recognise your game build it turns itself off. Playing online with modded files can desync or get you removed.

## Reading the docs

The same pages are in the editor (**Docs** in the top bar, with search and reading settings) and as a static site you can host anywhere: run `node docs/build-docs.js` and open `docs/site/index.html`. On the site press **/** to search; code blocks have a copy button; printing a page gives a clean black-on-white copy. The API reference and the cookbook are generated: the API from the function tables in `loader/proxy.cpp`, the cookbook from the `.lua` files in `docs/cookbook/`.

Boxes mark **Tip**, **Note** and **Warning**. Anything described as "not verified" has been built and checked offline but not played in the game yet; the [Feature matrix](feature-matrix.md) lists what was proven and how.

## Project documents (in the tool folder)

| File | What |
|---|---|
| `README.txt` | install and everyday use |
| `MODDING.md` | the full Lua API, loader behaviour, loot / boss / dashboard / workshop details, test bridge |
| `PROJECT_STATUS.md` | what is built, what is verified in the game, what is not |
| `CHANGELOG.md` | changes per version (current: see `VERSION`) |
| `CONTRIBUTING.md` | layout, extension API, rules, how to run the tests, license (MIT) |
