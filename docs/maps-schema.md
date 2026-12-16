# Map file format (JSON level schema)

`server/mapgen` turns a small JSON description into a **new Dungeon Defenders map package** (`DD_<id>.upk`, UE3 v679, uncompressed).
It is a prototype. Offline the output re-parses, references resolve and the navigation graph connects every spawn to the crystal. **In the real game (2026-12-15, 32 and 64-bit) the
sample maps load, the hero stands on the generated floor, enemies spawn at the generated points, walk to the crystal and a wave ends**; see
`research/newmaps/05-ingame-results.md` (lab notebook) and the "proven / hypothesised" table at the end of this page. Test plan: `research/newmaps/04-ingame-test-plan.md`.

```
node tools/mapgen-cli.js check   <level.json>                       schema + walkable-area checks (no game files needed)
node tools/mapgen-cli.js preview <level.json>                       ASCII picture: # floor, S spawn, C crystal, P player start, + prop
node tools/mapgen-cli.js build   <level.json> --out <dir>            writes <dir>\DD_<id>.upk and DD_<id>.report.json, runs the validator
node tools/mapgen-cli.js build   ... --stage 0..4                    bisect: 0 rename only, 1 + gameplay/nav/Level, 2 + floors/walls, 3 + props, 4 + lights (default)
node tools/mapgen-cli.js validate <map.upk> [--skeleton DD_Entryway_03]
node tools/mapgen-cli.js meshes  [--skeleton DD_Entryway_03]         props you can place (carried by that skeleton)
node tests/mapgen-tests.js [work dir]                                112+ checks
```

The CLI refuses to write inside the game folder (`--install` overrides). The skeleton is read from `--skeleton-dir` / `DD_SKELETON_DIR`
(a scratch copy, e.g. `D:\ddmaps`) or from `<game>\UDKGame\CookedPCConsole` (read only, decompressed in memory, about 0.6 s).
Three samples live in `server/mapgen/samples/` (`tiny-arena`, `two-lane`, `spiral`).

## How a map is made

1. The **skeleton** (a stock crystal-defence wave map, default `DD_Entryway_03`) is kept byte for byte: all Kismet (waves, spawners, victory),
   WorldInfo/MapInfo (game mode), crystal, forge, chest, billboards, PlayerStarts, spawn Notes, flight nodes, Pylon and all embedded content stay
   at the same export index and file offset.
2. The generator **rewrites** only: the Level export (actor list, empty texture-streaming map, emptied BSP physics cache, new nav heads, precomputed
   visibility removed), WorldInfo (title, KillZ), the gameplay actors (positions), the two `NavigationMeshBase` exports (generated), a few Kismet
   variables (`waves`), and **appends** new `StaticMeshActor` exports (floor, walls, props) and `DirectionalLightToggleable` exports.
3. Stock level art (Emitters, ambient sounds, collection actors, blocking/tower volumes ...) is dropped from `Level.Actors` (the exports stay in the
   file as unreferenced objects, which keeps every bulk-data offset valid).
4. The name/import/export/depends tables are re-written at the end of the file and the header offsets updated ("append" strategy).
5. Package name -> `DD_<id>`, new GUID (deterministic from the level JSON, `--guid` overrides).

## Top level

| key | type | default | meaning |
|---|---|---|---|
| `name` | string | required | title shown in `WorldInfo.Title`; 1-40 chars of letters, digits, space, `_`, `-` |
| `id` | string | from name | file stem; the file becomes `DD_<id>.upk` (`DD_` is added unless present) |
| `file` | string | `DD_<id>` | exact file stem / package name (no `DD_` added); also `--file-stem` on the CLI. Used for the overwrite fallback in the test plan |
| `skeleton` | string | `DD_Entryway_03` | stock wave map to clone the logic from. Tested: `DD_Entryway_03`, `DD_Lev_04`, `DD_Forest1`, `DD_BurningArena`. Must contain a `DunDefCrystalCore` |
| `cellSize` | number | 128 | grid cell in unreal units; power of two 32..512. Navigation is one quad per cell, so budget about 3000 cells (hard limit 6000) |
| `floorZ` | number | 0 | height of the floor unless a primitive has its own `z` |
| `wallHeight` / `wallThickness` / `floorThickness` | number | 384 / 32 / 64 | greybox wall and floor block sizes |
| `lighting` | string | `dynamic` | `dynamic` (sun + fill `DirectionalLightToggleable`, meshes accept dynamic light), `unlit` (all greybox materials replaced by `Base_Materials...SM_Opaque_Unlit`), `baked` (no light actors, no changes: expect dark), `both` (= dynamic) |
| `objective` | string | skeleton's | `DunDefMapInfo.DefaultMissionObjectiveText` |
| `maxTowerUnits` | int | skeleton's | `DunDefMapInfo.MaxTowerUnits` |
| `waves` | object | none | Kismet tuning: `final` (FinalWaveNumber) or any `SeqVar_Int/SeqVar_Float` `VarName` of the skeleton, e.g. `FirstWaveBuildTime`, `EnemyNumMultiplier`, `BuildTimeDecreasePerWave`, `GlobalTreasureChestNum`. Unknown names are reported as warnings |
| `rooms`, `corridors`, `lanes` | arrays | `[]` | walkable area, see below |
| `playerStart` | `{pos:[x,y], yaw}` | required | hero spawn (the skeleton's 5 PlayerStarts are placed on a 100 unit ring around it) |
| `crystal` | `{pos:[x,y]}` | required | crystal core (placed 150 units above the floor, as stock) |
| `forge`, `chest` | `{pos:[x,y]}` | next to the crystal | optional explicit positions |
| `spawns` | `[{pos:[x,y], lane?}]` | required | enemy spawn points, see below |
| `props` | array | `[]` | decoration / cover, see below |

Coordinates are `[x, y]` in unreal units, +x east, +y north in `preview`. The grid is aligned to multiples of `cellSize`, cell `(i,j)` covers
`[i*S,(i+1)*S) x [j*S,(j+1)*S)`. Pick coordinates of the form `64 + 128*k` for cell centres (lane centre lines) and multiples of 128 for room edges.

## Walkable area

* `rooms[]`: `{center:[x,y], size:[w,h], z?, material?}` rectangle; edges snap to the grid.
* `corridors[]`: `{from:[x,y], to:[x,y]}` or `{path:[[x,y],...]}`, plus `width` (default 3 cells), `z?`, `material?`.
* `lanes[]`: `{id?, path:[[x,y],...], width, z?, material?}`: a polyline swept with a width (a cell belongs to the lane when its centre is closer than `width/2`;
  `width: 384` on a cell-centre line = 3 cells wide). Lanes extend half a width past their end points so they join neighbouring rooms.
* `material`: `floor` (stone), `wood`, `plain`, or any `Package.Group.Material` already imported or in Startup_INT/Engine (unknown ones are
  added as imports: only use stock materials, see `research/newmaps/03` section 3.1).
* A cell has exactly one height. Overlapping areas at different heights are an error; ramps and steps are not generated (the navmesh emits no
  drop-down / mantle edges), so adjacent areas should share `z` (the checker warns about steps above 40 units).

All areas are rasterized to cells; every walkable cell becomes one navigation polygon, floors are merged into few rectangles, and every boundary run
becomes one wall block (visible + collision) and one obstacle-mesh quad.

## Spawns, crystal, player start

`spawns[].pos` must be over a walkable cell connected to the crystal (checked on the cell grid before building and again on the generated polygon
graph afterwards). The skeleton has 11 to 18 enemy spawn lists (`SeqVar_ObjectList` of Notes, one list per spawner such as SpawnEast/South/West,
Spider, Sharkmen, Djinn, Ogre ...): list *n* is assigned to `spawns[n mod count]` and its Notes are spread in a small spiral around that point, so
**every stock spawner works unchanged and the enemy groups come from your spawn points**. Notes sit 72 units above the floor, as stock.
`lane` is informational in this version.

## Props

`{mesh, pos:[x,y], z?, yaw?, scale?, material?, collide?}`

* `mesh`: `cube` / `block` (`DunDefMisc.CollisionCube`, 256 uu cube with convex collision, always resident) or the object path of a StaticMesh **that the skeleton carries** (see
  `meshes` command; for `DD_Entryway_03`: e.g. `DunDefEnvironment2.Mesh.Pipe_LampShape1_HI`). A mesh from another donor map is rejected with a hint (map-local art cannot be imported across
  maps; use that map as `skeleton` or copy exports, not implemented).
* `scale` is uniform (1 = mesh size), `yaw` in degrees, `collide: false` removes collision.

## Navigation (what is generated)

One `Pylon` (placed at the crystal, `ExpansionRadius = min(7168, 1.05 x half diagonal)`), a **path mesh** (`NavigationMeshBase`, kind 14: one CCW quad per cell, one edge record per shared side,
60 byte stride like the donor) and an **obstacle mesh** (kind 0: one vertical wall quad per boundary run, normals pointing into the floor), plus
the `nextNavigationPoint` chain Pylon -> PlayerStarts -> FlightPathNodes and the Level nav heads. Flight nodes are spread along lane polylines 520 units above the floor.
Footprints larger than about 14000 units are rejected (one pylon only).

## Report (`DD_<id>.report.json`)

Skeleton file, package name/GUID, what was dropped, kept, parked, how many Kismet actors were found, nav statistics, new actor counts, Kismet values changed, and the validator result.

## Proven vs hypothesised

Offline rows come from the validator and tests; "game" rows were measured in the real game on 2026-12-15 (notebook: `research/newmaps/05-ingame-results.md`).

| Area | Status |
|---|---|
| Package container: re-parse with our two parsers (`server/upk.js` and `mapgen/pkgmodel.js`), header counts, table offsets, no overlaps, all name/class/outer/archetype refs resolve, imports closed, NetIndex unique, NetObjectCount = max + 2 | proven offline (validator, 140 checks) |
| Untouched skeleton exports byte-identical and at the same offsets (3555 of 3673) | proven offline |
| Level export rewritten and re-parsed by an independent tool (`research/newmaps/tools/outline.js`) | proven offline; **the game accepts it** (stage 1 loads, game) |
| Tables moved to the end of the file; new names/imports/exports; export data appended | **proven in game** (stages 0-4 load, 32 and 64-bit; no fallback F1-F3 needed) |
| New `.upk` in CookedPCConsole is found by `map <stem>` | **proven in game**, with one rule: the file must exist when the game starts. A file added while the game runs is not found (LoadLevel silently returns to the main menu). Overwriting an already known file name works |
| Navigation meshes (our conforming grid, one quad per cell) | **proven in game**: enemies walked from the spawn points to the crystal on all three samples (tiny arena, two lanes, spiral). The engine-side oracles of the test plan were not needed and not run |
| Collision: CollisionCube (`StaticMeshActor`, scaled non-uniformly) as floor, 4 walls and a pillar | **proven in game**: hero stands (z 81), walls block on all four sides (stop about 76 units before the wall face), a pillar blocks, the void beyond the edge drops the hero |
| Look: CollisionCube + stock stone/wall materials + two `DirectionalLightToggleable` | **proven in game after a fix**: lit, textured floor and walls (32 and 64-bit). Before the fix the floor was black because the lights carried `LightingChannels` with every channel false (now written explicitly) |
| `lighting: unlit` (SM_Opaque_Unlit) | proven in game: flat pale-green floor and walls, guaranteed visible |
| `lighting: baked` | stage 2/3 builds (no light actors) were black, as expected |
| Waves, spawners, wave end driven by the donor Kismet | **proven in game**: wave 1 spawned 9 Goblins at the generated spawn points, they attacked the crystal (an idle hero lost the crystal in 16 s: Game Over screen), forced kills ended the wave, the wave counter advanced. The victory flag was set after the final wave, but with `waves=N` forgeprogress.lua forces `DoLevelVictory`, so the donor's own victory path is not separately proven |
| Props: stock kit meshes (lamp, pipe light, stairs, trim) | loads without a crash; not looked at (camera). The cube pillar is proven |
| Tower building | **works but is unrestricted**: with the donor's `TowerAllowance`/`TowerPrevention` volumes dropped, a defense can be built anywhere (a Holy Cannon was built in the void at (1500,0,0)). Fallback F5 (keep the volumes over the floor) is not implemented |
| Flying enemies, mini-map picture (donor texture), doors/cameras that Kismet referenced (parked 40000 up), forge and chest use | not verified (forge exists at (576,384,40), one chest on the floor, four parked) |
| Custom mission menu entry for a generated map | not tried (needs a Startup_INT edit) |
