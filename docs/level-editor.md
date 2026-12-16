# Level editor (tool page **Level editor**)

A visual editor for **generated maps** (`server/mapgen`, schema in `docs/maps-schema.md`). You paint a top-down grid, place the crystal, the hero start, enemy spawns, the forge, a chest and props, see at once whether enemies can walk from every spawn to the crystal, build the `.upk`, and (with a guarded button) install it next to the stock maps. Open it from the navigation bar (**Level editor**, `http://localhost:8777/leveledit.html`).

Files: `web/leveledit.html`, `web/leveledit-page.js` (page), `web/leveledit-core.js` (model and checks shared with the server), `server/ext/leveledit.js` (routes, build, install), `tests/leveledit-tests.js`.
Status: the editor, the checks, the build and the install guard are built and tested offline and in the tool's own browser page. What the game does with a map is what `research/newmaps/05-ingame-results.md` proved (maps load, play and finish on 32 and 64-bit); **the editor itself has not been used with the running game** (the game worker QAs that).

## The screen

| Area | What it does |
|---|---|
| Left: **Tools** | Select, Pan, Floor, Wall, Room, Corridor, Lane, Spawn, Player, Crystal, Forge, Chest, Prop (keys V H B E R C L S P Y G T O). Below: the options of the active tool (brush size, material, height, width, snap, prop yaw/scale/material/collision), the **Prop kit**, **Levels** (samples, your library, New level, Save as). |
| Centre: the **map** | Top-down, north up, 1 grid square = one cell (`cellSize`). Floor is shaded by material; a thick line is drawn on every floor edge because the generator puts a wall there. Orange dashed lines are the path every spawn takes to the crystal, red hatching is floor nobody can reach, circles are problems (red error, gold warning). Toggles: grid, paths, islands, **lighting preview** (unlit = flat green, baked = dark, dynamic = lit stone), labels. Mouse wheel zooms at the cursor, Space or middle button drags the view, `0` fits the level, `+` `-` zoom. |
| Right: tabs | **Level** (name, id, skeleton, cell size, wall and floor sizes, lighting mode), **Selected** (every field of the object, duplicate, delete, list of all objects), **Waves**, **Check**, **Build**, **Runtime**, **JSON**. |
| Bottom bar | Cursor position, cell, zoom, cell budget and the live verdict. |

## Drawing

* **Floor** paints cells (brush 1 to 8 cells). Each stroke becomes merged `rooms[]` entries; hold Shift to erase instead. Floor of a different height is never painted over (it would be an error).
* **Wall** removes floor. The generator builds a wall block and a navigation obstacle on every floor edge, so cutting floor away is how you make walls, pits and pillars that enemies respect. A corridor or lane that you cut becomes plain rooms (its flight-node path is lost).
* **Room**: drag a rectangle (edges snap to the grid). **Corridor**: drag from point to point, width in cells. **Lane**: click the points of the lane, Enter or double click to finish, Backspace removes the last point, Esc cancels. A lane is floor of the chosen width and also places flying-enemy path nodes.
* **Spawn / Player / Crystal / Forge / Chest** place the points; clicking an existing one with the same tool moves it. The crystal and the hero start are required (they can be moved, not deleted); Forge and Chest are optional (default: beside the crystal). Right click deletes the object under the cursor in any tool; Delete deletes the selection; arrow keys nudge by a cell (Shift = quarter cell); `[` and `]` turn props and the hero start.
* **Prop** places the chosen mesh. The kit list shows the stock pieces that the chosen skeleton map carries (the same list as `node tools/mapgen-cli.js meshes`) plus `cube`, a collision block you can scale (a pillar, cover, an inner wall for heroes). Props are not on the navigation mesh: they block heroes but enemies are not routed around them, use **Wall** for that. If the Assets page exists and writes `data\assets-index.json` (`{ "meshes": [ { "path": "Pkg.Mesh.Name", "label": "...", "size": [x,y,z] } ] }`), those custom meshes appear in the kit list as category `custom`.
* **Height**: the tools can draw at another height (tick the box beside *Height (z)*). Areas of different heights must not overlap and enemies cannot cross a step above 40 units; the checks tell you.
* **Snap**: cell centre (the grid the generator uses for spawn and crystal points), half cell, 16 units, cell corner or free.
* **Undo / redo**: Ctrl+Z, Ctrl+Y (also Ctrl+Shift+Z), 300 steps. **Ctrl+S** saves. Your work is also kept in the browser (restored when you come back) and the header shows `changed` until you save.

## Live validation (Check tab)

The page checks the level after every change with the same rules the generator uses before it builds (`layout.normalize`), without a round trip: walkable area, overlapping heights, every spawn and the hero start connected to the crystal over walkable cells (4-neighbour, steps above 40 units block), points over floor, footprint under 14000 units, cell budget (about 3000 recommended, 6000 hard), name and id, `waves.final` range, and warnings (spawn very close to the crystal, isolated floor, prop on the crystal, `baked` lighting is black). A second answer comes from the server (`POST /api/leveledit/check`, the generator's own `normalize`, shown as **Generator**). `tests/leveledit-tests.js` proves the two agree on the samples and on 120 random levels. The full navigation graph and the package validator run when you build.

## Waves tab

`waves.final` (the last wave, 1 to 100), the other Kismet variables the generator knows (`FirstWaveBuildTime`, `EnemyNumMultiplier`, `BuildTimeDecreasePerWave`, `GlobalTreasureChestNum`) and any other `SeqVar_Int/Float` name, the mission objective text and `maxTowerUnits`. Per-wave enemies are not part of a map: design them in the **Wave editor** (link on the tab) and give the wave script this map's file name. The generated map reuses the skeleton's own waves and spawners (the enemy groups come from your spawn points).

## Build

**Build map** (header or Build tab) writes `DD_<id>.upk`, `DD_<id>.report.json` and `DD_<id>.level.json` into **`ModTool\data\maps-out`** by running `tools/mapgen-cli.js build` (about one second with the skeleton at hand). It never writes into the game folder and refuses an invalid level. The skeleton map is read from `DD_SKELETON_DIR` or the game's `CookedPCConsole` (read only, decompressed in memory). The Build tab shows the log, the validator verdict, the size and the **map command** to type in the game:

```
map DD_<id> 0 as=CAMPFF waves=<final>
```

(`as=CAMPFF` borrows the settings of the Foundries and Forges mission; `waves=N` is the final wave; see `maps.lua` in MODDING.md.) The same level JSON builds from the command line: download it from the JSON tab and run `node tools/mapgen-cli.js build level.json --out <dir>`.

## Install to game (guarded) and Remove

Proven steps (`research/newmaps/04-ingame-test-plan.md`, `05-ingame-results.md`): copy the `.upk` into `UDKGame\CookedPCConsole` **before the game starts**, then `map <stem> ...`. A file added while the game runs is not found (the level silently returns to the menu). The Install button on a built map therefore:

1. **refuses while Dungeon Defenders runs** (and the buttons are disabled with a hint);
2. refuses anything that is not a full (stage 4) build with a passing validator result, or that is not a package (magic number check);
3. **never replaces a file this tool did not install**: if `CookedPCConsole\<stem>.upk` exists and is not in the manifest (a stock map, a foreign file) nothing happens and you are told to give the level another id;
4. backs up a file of its own that it replaces (`data\leveledit\backups`, newest 3 kept);
5. copies exactly that one file (temporary name, then rename), records its checksum in `data\leveledit\installed.json` and shows the map command. It asks for confirmation first.

**Remove from game** (Installed list) refuses while the game runs, only deletes files listed in the manifest, refuses a file whose checksum changed after install unless you confirm (a copy is kept), and removes the manifest entry. Nothing else in the game folder is ever written by the Level editor. Known limits of generated maps (from the in-game results): towers can be built anywhere (the stock allowance volumes are dropped), there is no menu entry for the map (use the command), the mini-map shows the donor's picture, flying enemies and the forge/chest use were not verified.

## Library, samples, import and export

* **Levels** (left): the three samples (`tiny-arena`, `two-lane`, `spiral`) open as copies; *Save level* stores your level in `data\leveledit\levels\<name>.json` (an overwritten or deleted file is copied to `backups\levels` first); *Save as...* saves a copy.
* **JSON tab**: the level exactly as `mapgen-cli` reads it; edit and press **Apply** (undoable), **Copy**, **Download**, or **Import file...**. Paste a level from anywhere, the page checks it.

## Runtime level scripts (tab **Runtime**)

Patch an existing map when it loads (`ForgeMods\levels\<name>.json`, format `forge-level`): spawn extra cover or props, remove actors. The format, the validator and the save/copy buttons exist; the in-game Lua runner is still to be written by a game worker, so a copied script does nothing yet. Full format and the runner contract: **MODDING.md, "Runtime level scripts and the Level editor"**. The tab validates as you type, can turn the props of the current level into a spawn list, keeps a library (`data\leveledit\runtime`) and copies scripts to the builds that have a `ForgeMods` folder (refused while the game runs, replaced files backed up).

## Routes (`server/ext/leveledit.js`)

`GET /api/leveledit/state | level?name= | sample?name= | meshes?skeleton= | runtime?name=`; `POST /api/leveledit/check {level}`, `import {text}` (no writes), `save {name, level, overwrite?}`, `delete {name}`, `build {level, stage?}`, `builds/delete {file}`, `install {file}`, `uninstall {file, force?}`, `runtime/validate | save | delete | deploy | undeploy`. Names are checked on every route (letters, digits, `_`, `-`; Windows device names refused), uploads are limited to 2 MB, and every route that writes into the game folder (`install`, `uninstall`, the runtime copy routes) refuses while the game runs. Tests: `node tests/leveledit-tests.js <work dir> [--skeleton-dir <dir>] [--quick]`.

## Not verified (needs the game)

Playing a map made with this editor (the generator's output for the three samples was proven; arbitrary shapes use the same code paths but only the samples were played), the Install button against the real `CookedPCConsole` (tested on scratch copies), the runtime script runner `levels.lua` (runs in the 32-bit game from `Levels.define`, but cannot read the deployed `levels\*.json` until the loader has a `forge.fs` `levels` area: `research/limits/proposed/levels-fs.patch.md`; see MODDING.md "What the runner does"), custom meshes from the Assets page (hook only), how a map with a different skeleton (`DD_Lev_04`, `DD_Forest1`, `DD_BurningArena`) behaves in the game (the generator builds and validates them; not played).
