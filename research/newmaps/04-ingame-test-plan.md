# 04 - In-game test plan for generated maps (for the game worker)

Status: **executed 2026-12-15, results in `05-ingame-results.md`** (ladder G0-G6 passed; one generator fix). Original note: written before the game was launched. Everything offline is already green
(`node tests/mapgen-tests.js <work dir>`, 112+ checks). These tests answer the questions that cannot be answered offline.
Rules for every step: back up before touching game files, test on 32-bit first (`Play with Live Editing.bat` / the normal loader), then 64-bit,
read the newest log in `Logs\` after every load (first `Error`/`Warning` line that names the package or an object path), keep notes of the exact
command, the observed result and a screenshot. Remove all test files when done.

## 0. Build the test maps (no game needed)

```
cd "<game folder>\ModTool"
node tools/mapgen-cli.js build server/mapgen/samples/tiny-arena.json --out <work dir>\gen --stage 0   --file-stem FG_S0
node tools/mapgen-cli.js build server/mapgen/samples/tiny-arena.json --out <work dir>\gen --stage 1   --file-stem FG_S1
node tools/mapgen-cli.js build server/mapgen/samples/tiny-arena.json --out <work dir>\gen --stage 2   --file-stem FG_S2
node tools/mapgen-cli.js build server/mapgen/samples/tiny-arena.json --out <work dir>\gen --stage 3   --file-stem FG_S3
node tools/mapgen-cli.js build server/mapgen/samples/tiny-arena.json --out <work dir>\gen             --file-stem FG_S4     (full map)
node tools/mapgen-cli.js build server/mapgen/samples/two-lane.json   --out <work dir>\gen
node tools/mapgen-cli.js build server/mapgen/samples/spiral.json     --out <work dir>\gen
```
Each prints `validator: OK`. Pass `--skeleton-dir <scratch dir>` to use the scratch copy of DD_Entryway_03 instead of the game file. Output: `<work dir>\gen\<stem>.upk`
(32 MB uncompressed) and `<stem>.report.json`. The stage builds are the **bisection ladder**: each stage adds one class of change, so the first failing stage names the culprit.

| stage | what changed against the stock donor `DD_Entryway_03` | question it answers |
|---|---|---|
| 0 | package name + GUID, tables moved to the end of the file, nothing else | is a new `.upk` discovered and loaded; is the moved-tables layout accepted |
| 1 | + Level export rewritten (no art actors, no visibility blob, empty BSP cache), gameplay actors re-placed, generated nav meshes, WorldInfo/Kismet tuning | does the engine accept our Level block, our navmesh, our re-placed gameplay actors (no new exports yet) |
| 2 | + floor and wall `StaticMeshActor`s (new exports, new imports for materials) | new exports/imports/names; collision of scaled `CollisionCube`; materials |
| 3 | + props (cube pillars, a stock lamp mesh) | meshes carried by the skeleton |
| 4 | + two `DirectionalLightToggleable` lights | dynamic lighting |

## 1. Install (per test)

Copy the file into the game's cooked folder (the same folder as the stock maps) and remove it afterwards. Nothing else is modified.
```
copy <work dir>\gen\FG_S0.upk "<game folder>\UDKGame\CookedPCConsole\FG_S0.upk"
```
Then start the game with the loader, open the console (the tool's Lua console / `forge` command line) and load with the `maps.lua` command:
```
map FG_S0 0 as=CAMPFF            (file name without .upk; diff 0 = easy; as=CAMPFF borrows "Foundries and Forges" mission settings, the donor's mission)
map FG_S4 0 as=CAMPFF waves=3    (waves=N sets the final wave through Main.SetFinalWaveNumber)
```
`maps.lua` turns this into `GameReplicationInfo.LoadLevel("FG_S0.udk", true, true)`. The `.udk` extension is a name only; the file is `FG_S0.upk` (stock maps work the same way, CrystalArea1 and EmeraldCity are loaded like this today).
Baseline first: `map CAMPFF 0 waves=3` (the stock donor) must load, show a hero and run a wave. If it does not, nothing below is meaningful.

## 2. Test ladder

Record for each: loads Y/N, hero spawns Y/N, crash Y/N, first log error, screenshot. Stop at the first failure and use section 3.

| id | file | command | pass criteria | what a failure usually means |
|---|---|---|---|---|
| **G0** | stock | `map CAMPFF 0 waves=3` | loads, hero, wave runs | environment problem; fix before anything else |
| **G1** | `FG_S0` (stage 0) | `map FG_S0 0 as=CAMPFF` | **the donor's own level appears** (stock Foundries and Forges, original geometry, because stage 0 changes nothing but the container) and plays like G0. Log shows `FG_S0` being loaded | discovery failure (nothing loads / "can't find file"): go to fallback F1/F2. Crash or log complaint about names/exports/offsets: the moved-tables layout is not accepted: go to fallback F3 |
| **G2** | `FG_S1` (stage 1) | `map FG_S1 0 as=CAMPFF` | level loads; **no stock art visible** (void with the donor's fog/sky); a hero spawns somewhere (PlayerStarts are over the generated floor area, but there is no visible floor yet at stage 1, so the hero may fall until KillZ = -1500: that is expected). Check with `forge.all("PlayerStart")` positions and `forge.all("DunDefCrystalCore")[1]:get("Location")`: crystal at (576, 64, 150), player starts around (-576, 64, 80) | Level block rejected (crash at level serialization / access violation after "Serialize Level"), or Pylon/nav chain problem |
| **G3** | `FG_S2` (stage 2) | `map FG_S2 0 as=CAMPFF` | a 2048x2048 stone-textured floor with four walls, hero spawns standing on it (Z stable, check twice a second with `forge.all("DunDefPlayer")[1]:get("Location")`), cannot walk through the walls or off the edge | invisible (material/lighting: see L-tests), hero falls through (collision of scaled `CollisionCube` not accepted), crash on spawn |
| **G4** | `FG_S3` (stage 3) | `map FG_S3 0 as=CAMPFF` | + two wooden pillars and a lamp mesh; pillars block the hero | prop mesh import failure (log names the object) |
| **G5** | `FG_S4` (stage 4, full) | `map FG_S4 0 as=CAMPFF waves=3` | everything above, lit; build phase UI shows; skip the build phase (`forge.call(pc,"ServerWantToSkipBuildPhase",true)`, see research 03 section 9); wave 1 spawns **at the generated spawn points** (north / south edge of the arena: look at the first enemies' `Location`) and **walks to the crystal** | see nav and Kismet checks below |
| **G6** | `DD_FG_TwoLane`, `DD_FG_Spiral` | `map DD_FG_TwoLane 0 as=CAMPFF` | same as G5 on a lane layout; enemies follow the lanes (two lanes) / the spiral | nav quality; compare with the arena |

### Nav oracles (read-only, cheap)
After G5 loads, from the Lua console with an enemy controller `c` (`forge.all("DunDefEnemyController")[1]` once a wave runs):
`NavigationHandle.IsBoxOnNavMesh`, `GetNearestNavMeshPoint`, `FindPylon`, `GetPylonFromPos` (names from research 02 section 6; check the signatures with `forge` introspection first). Expected: true on any floor cell, the pylon found at the crystal position. Log lines containing `NavMesh`, `path`, `no paths` or `not inside the navmesh` are the failure signature (research 02 E2).

### Gameplay checklist for the full map (G5/G6)
1. Hero spawns standing, camera sane, no fall-through. 2. Crystal visible and damageable, HUD shows crystal health. 3. Forge and treasure chest exist next to the crystal and can be used. 4. Build phase timer runs (`FirstWaveBuildTime` default 60), towers can be placed on the floor (if "cannot build here": the dropped `DunDefTowerAllowanceVolume`s are needed: see F5). 5. Wave 1 enemies spawn at the generated spawn points, path to the crystal or the heroes/towers, and the wave completes. 6. Final wave (`waves=3` or the JSON `waves.final`) ends in the victory screen. 7. Mini-map: wrong picture (donor texture), only record whether it crashes. 8. Flying enemies (wave 3+ has djinn/wyverns in the donor tables): they move between `FlightPathNode`s above the arena or idle (record which). 9. Esc to menu and reload of the same map twice, then a stock map (no leak/crash). 10. Repeat on 64-bit (`Play 64-bit with Mods.bat`).

### Lighting variants (after G3 shows geometry)
Build the same level with `"lighting": "unlit"`, `"baked"`, `"dynamic"` (edit the JSON copy, `--file-stem FG_L1/L2/L3`) and screenshot at a fixed spot with the hero in frame:
`baked` = geometry with no lights (expected: black), `dynamic` = sun + fill, `unlit` = flat. Record for each: geometry visible, hero brightness, any shader-compile hitch (one-off stall on first draw is fine). The default `dynamic` is a guess; `unlit` is the guaranteed-visible fallback, if it also fails the material import (`Base_Materials.StaticMeshes.Unlit.SM_Opaque_Unlit`) is wrong.

### Menu entry (after G5 works): custom mission
In the tool's Missions page, or `POST /api/missions/add` with `{ base: "CAMPFF", tag: "FGTINY", name: "Tiny Arena", LevelFileName: "DD_FG_TinyArena.udk", ... }` (the validator requires `DD_FG_TinyArena.upk` beside `Startup_INT.upk`), then Apply to game. Pass: the entry is listed, `map FGTINY` and the menu start it with the right final wave. Keep `GameInfoClassOverride` blank.

## 3. Failure triage and fallbacks

| symptom | meaning | next step |
|---|---|---|
| G1 "map not found" / silently loads the menu | a new file in CookedPCConsole is not discovered | **F1**: put the file in `UDKGame\CookedMods\` (`CachePath` in UDKEngine.ini, the exe has `CookedMods\%s-%llu_Published.upk`, try both `FG_S0.upk` and `FG_S0-1_Published.upk`). **F2**: overwrite an unlisted stock map with a backup: build with `--file-stem Lunar_PVP_V2` (or `Valentines_2012_Test`, 11 MB), copy over `UDKGame\CookedPCConsole\Lunar_PVP_V2.upk` after `copy ... .bak`, then `map Lunar_PVP_V2 0 as=CAMPFF`; restore the backup afterwards |
| G1 crash/"bad name index"/"serial size mismatch" in the log at package open, **but a plain rename (donor bytes untouched) works** | moved tables / `TotalHeaderSize` semantics | **F3**: build a stage-0 variant that keeps the tables in place: `Pkg.serialize()` has the single place to change (`server/mapgen/pkgmodel.js`); alternatives are (a) rebase the bulk-data offsets of Texture2D/LightMapTexture2D/StaticMesh exports and put the tables in front (needs per-class parsers, see research 03 section 2.1 strategy A), or (b) recycle existing export/name/import slots so no table grows (kept bytes stay). Report the exact log line first |
| G1 works but G2 crashes | Level block, nav mesh or relocated actor | bisect inside stage 1: build with a Level copied from the donor (change `buildLevel` to keep the donor trailer) or an empty obstacle mesh (`stage` 1 + edit); the log prints the object path |
| enemies stand still at spawn, log "has no paths" | navmesh not accepted or Pylon not found | check the oracles; try research 02 E3 (one-quad mesh), E5 variants (`f1 = length`, `netIndex -1`, empty obstacle mesh); try `forge.call(pc,"ConsoleCommand","GENERATENAVMESH ...")` (research 02 E1) |
| enemies spawn but ignore the crystal | Kismet/targets | compare with the stock map; check `CrystalCoreActor` SeqVar still references the crystal (`Main_Sequence.SeqVar_Object_2`, export 2992 of the donor) |
| hero spawns in the void | PlayerStarts disabled or wrong place | compare `PlayerStart.bEnabled`; stock unlisted levels have `bEnabled=false` (maps.lua fix_spawn / "Fix levels with no hero" setting) |
| floor invisible/black | lighting | lighting variants above; `unlit` |
| hero falls through the floor | collision | tiny arena variant with a thicker floor (`floorThickness` 256) and `CollisionCube` check; research 03 T4 matrix |
| cannot place towers | dropped TowerAllowance/TowerPrevention volumes | F5: add a `keepDonorVolumes` stage (not implemented): re-place the skeleton's allowance volumes over the floor (their brush Models are kept in the file) |
| doors/camera/cinematic problems at level start | Kismet-referenced Camera/Skeletal doors were parked/moved | note exactly what is wrong; the generator parks Kismet-only actors 40000 units above the map centre |

## 4. What to report back

A table with one row per test id: result, log excerpt (the first error), screenshot path. The three most valuable answers, in order:
1. G1: is a new `.upk` in `CookedPCConsole` discovered and does the **moved-tables** container load? (decides whether the whole approach stands)
2. G5: do enemies path to the crystal on a generated navmesh? (decides whether we need the research 02 fallbacks)
3. Lighting: which variant is visible and good looking.

## 5. Cleanup
Delete every `FG_*.upk` / `DD_FG_*.upk` from `UDKGame\CookedPCConsole` (and `CookedMods`), restore any `.bak` made for fallback F2, run Steam "Verify integrity" only if a stock file was overwritten and the backup is gone.
