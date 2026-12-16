# contrib: content developed outside the live set

**Status: all 13 mods were tested in the game and promoted on 2026-12-16** (gameplay: `GAMEPLAY-MODS.md`; forgepad, colorblind, hudlayout2, subtitles, forgepack: `docs/feature-matrix.md`). The copies here are the source of the specs; keep them identical to `Binaries\Win32|Win64\ForgeMods\mods`. The levels are shipped as JSON and built by the user (`docs/content-packs.md`); they were each played for one wave.

| Folder | Content |
|---|---|
| `mods/` | sources of the 13 promoted Lua mods (`<name>.lua`), tested by `node tests/luasim-tests.js --contrib` |
| `specs/` | luasim behaviour specs of those mods (`<modname>.lua`) |
| `levels/` | 10 generated levels (`*.json`, mapgen schema) and `index.json` with the `map` commands; no `.upk` is committed |
| `packs/` | item and hero data (`items.json`, `heroes.json`, `budget.json`), their generators and `heroes-index.js` |

Build and validate everything: `node tools/build-contrib.js [--write]` (see `docs/content-packs.md`). It also writes a development `.forgemod` and manifest (still labelled "staged") outside the game folder; releases ship these mods in the starter package instead.

## Review status (offline review, no game)

Before the game tests, reviewed by reading every mod and running `node tests/luasim-tests.js --contrib`, `tests/contrib-mods-tests.js`, `tests/contrib-access-tests.js`, `tests/contrib-content-tests.js` and the workshop analyzer (live + contrib). All of these run from `node tests/all.js <work dir>`.

Mods (13): arenawaves, bestiary, bounties, newgameplus, towerlab, lootrain, heroquests, speedrun (gameplay, see `GAMEPLAY-MODS.md`), forgepad, colorblind, hudlayout2, subtitles (access, see `docs/accessibility.md`), forgepack (30 items, 6 hero variants).

Known and expected analyzer notes (not bugs): the mods use `Progress`, `Perks`, `Ach`, `ForgeMenu`, `ForgeNet`, `ForgeMult`, `Loot`, `ForgeDefs` from live mods (soft dependencies, nil-guarded or queued via `ProgressLater` / `ForgeMenuLater`); forgepad and hudlayout2 hook `Console.InputKey` like forgemenu and forgekeys do (they only block keys they used; test the combination in game); hudlayout2 needs `Structs=1` for the exact cursor position (falls back to `forge.cursor()`).

Promote together (dependencies): forgepad + colorblind + subtitles + hudlayout2 (subtitles registers its panel with hudlayout2 and uses the colorblind registry); forgepack needs customheroes + ForgeDefs for the hero variants; lootrain needs loot; arenawaves/newgameplus need forgemult; all progress mods need forgeprogress. Each new mod's API table is whitelisted in `tests/luasim/globals-whitelist.txt`.
