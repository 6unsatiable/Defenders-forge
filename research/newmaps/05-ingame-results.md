# 05 - In-game results for generated maps (lab notebook)

Date: 2026-12-15. Worker: the single game agent. Plan followed: `04-ingame-test-plan.md` (ladder G0-G6). Game: 32-bit `Play with Live Editing.bat` first,
then the 64-bit game for one full pass. Test maps were built with `node tools/mapgen-cli.js build ... --out <work dir>\gen`, copied into
`UDKGame\CookedPCConsole`, loaded with the `maps.lua` command (`map <stem> 0 as=CAMPFF waves=3`), and **all removed afterwards**
(`CookedPCConsole` has no `FG_*` / `DD_FG_*` file, `CookedMods` is empty, `Startup_INT.upk` is untouched, md5 `fb261970935bef6ab62311bfde69bb4b`).
Saves, `ForgeMods\data`, `forge.ini` were backed up before and restored afterwards (md5 checked).

**Headline: the generated maps load, play and finish in the real game, 32 and 64-bit. One generator bug was found and fixed (the lights reached no mesh, so the
floor and walls were black).** Everything below was measured through the test bridge (`forge.all(...)`) plus screenshots, with the hero standing on the generated floor.

## Result table

| id | file | result | evidence |
|---|---|---|---|
| G0 | stock `CAMPFF waves=3` | PASS | loads, hero at (1191,129,-2), skipping the build phase spawned 9 enemies |
| G1 | `FG_S0` (stage 0, tables moved) | PASS (weak evidence for "donor look") | `loading file FG_S0.udk`, no crash, donor level plays (same hero start, same crystal (1795,138,110), wave of 9 spawned). The file's last-access time moved, but so did the donor's, so G2 is the real proof that our container is read |
| G2 | `FG_S1` (stage 1, Level block, nav, no art) | PASS | `WorldInfo.Title` = "Tiny Arena", crystal exactly at (576,64,150), 5 PlayerStarts, hero spawned and fell (no floor yet, expected) to z -12778, respawn screen. No crash |
| G3 | `FG_S2` (floor and 4 walls) | PASS for collision, black on screen | hero stands at z = 81 on the floor (stable for 8 s); floor spans x -896..1152; dropping the hero at 1300 falls to -2970 (void); a hero pushed at speed 4000 towards each of the 4 walls stops at 1076 / -820 / 1076 / -820 (so all four walls block); a hero dropped on a wall top at x=1100 stands at z=465 (wall top about 385). Black because stage 2 has no light |
| G4 | `FG_S3` (props) | PASS | 8 StaticMeshActors; a hero pushed into the 0.5-scale cube pillar at (-192,-320) stops at x=-332 (pillar face -256, the hero radius is about 76) |
| G5 | `FG_S4` (full, tiny arena) | PASS (functional), after the lighting fix also visible | see below |
| G6 | `DD_FG_TwoLane`, `DD_FG_Spiral` | PASS | see below |
| L1 | `FG_L1` (`lighting: unlit`) | visible, flat pale green floor and walls | proves the cube mesh renders and only the lighting was wrong |
| L3 | dynamic, floor material `plain` (EngineMaterials.DefaultMaterial) | black | rules out the stone material |
| L2 | dynamic, **after the LightingChannels fix** | floor and walls visible, stone textures, lit | screenshot `<work dir>\l2.png` (not kept in the repo) |
| L4 | dynamic + 4 real kit meshes as props (lamp, pipe light, small stairs, trim) | loads, no crash; the props were not clearly seen (the camera never looked at them) | not verified visually |
| 64-bit | `FG_S4` rebuilt with the fix | PASS | hero standing (z 81), void at 1500 falls, 9 enemies spawned at the generated points, both waves ended, victory flag set, lit floor and walls on screen |

### G5 details (tiny arena, 32-bit; repeated in 64-bit)
* Wave 1 spawn: the first enemy positions were (64,-704,81), (70,823,81), (72,-692,81), ... that is the two generated spawn Notes (64,-704) and (64,832). 9 Goblins.
* They walk on the generated floor (z 81) towards the crystal at (576,64): positions after 1 s steps (214,-479) -> (285,-373) -> (371,-330) -> (589,-195) ...
  A first run with no defences and an idle hero destroyed the crystal in 16 s of combat: **Game Over screen** (enemies reach and damage the crystal, 9 enemies spawned).
* Second run: the hero killed the enemies with a forced `TakeDamage` (the helper `wave.sh`); `bIsInCombatPhase` went false, the wave counter advanced, and after the
  final wave `bDoLevelVictory` was true and the victory panel showed. **Caveat:** with `waves=3` the loader's `forgeprogress.lua` calls `DoLevelVictory` itself when a mod
  shortened the level, so the victory screen shows that the game accepts the call on this map, not that the donor Kismet's own victory path ran.
* Hero spawned at (-545,-31,81) (PlayerStart ring around (-576,64)); wave counter shows "Wave 2/3" at load (same as stock with `waves=3`, an artefact of the `map` path).
* Forge at (576,384,40) and 1 treasure chest at (896,64,76) on the floor; the other 4 chests are parked at z=40000 by the generator (as designed).
* Tower building works: two Holy Cannons built through `Layout.place` at (0,0,0) and at (1500,0,0). **(1500,0) is in the void**: with the donor's `TowerAllowance` and
  `TowerPrevention` volumes dropped, the game allows a tower anywhere (also off the floor and on the spawn points). That is fallback F5 territory; not fixed.
* Flying enemies: not seen (the 3-wave run had Goblins and DarkElves only); `FlightPathNode`s (23) exist. Not verified.
* Reload: `map FG_S4` twice in a row, then the stock `map CAMPFF`: all three loaded, no crash.

### G6 details
* `DD_FG_TwoLane`: enemies appear at x about -1650 at y about -950 and y about +1050 (the two lanes), walk east along the lanes (x -1600 -> -1100 -> -500 -> -300), reach the crystal
  (704,64) (nearest enemy 264 away while the crystal health fell 1500 -> 900), then the wave was ended with kills and the victory flag was set.
* `DD_FG_Spiral`: enemies appear at (-1662,-1868), walk the outer ring east (x -1662 -> 1889 along y -1860), up the east side, west along the next ring (y -1167)
  towards the centre (64,64): the nearest distance fell from 2419 to about 1050 within 90 s. They follow the spiral path, not a straight line. Ended with kills, victory flag set.

## Attempts and what each taught (about 10 loads)
1. `FG_S0` (+ G0 baseline): a new `.upk` in `CookedPCConsole` is found and loaded; moved tables accepted. (F1/F2/F3 not needed.)
2. `FG_S1`: Level block, nav meshes, re-placed gameplay actors accepted.
3. `FG_S2`: new exports/imports (StaticMeshActor, materials) and the scaled CollisionCube accepted; collision works.
4. `FG_S3`: props accepted.
5. `FG_S4`: two DirectionalLightToggleable accepted; waves, spawns, nav, crystal damage, wave end work. Screen black (see 6-8).
6. `FG_L1` (unlit): visible. **Also found: a map file copied into the folder while the game runs is not found** - `LoadLevel` silently returns to the main menu ("The Summit",
   no crash, no log line). The file must exist when the game starts. Overwriting a file whose name the game already knows, while it is not the loaded level, works
   (used for the later rebuilds).
7. `FG_L3` (dynamic, plain material): still black, so not a material or texture problem. A property dump of the live light showed
   `LightingChannels` = bInitialized only, Static/Dynamic/CompositeDynamic all **false**; the mesh components have Dynamic = true.
8. **Fix** (`server/mapgen/mapgen.js`): the sun/fill light components copied `LightingChannels` from the donor's sun component (all false, it is a dominant light). The
   generator now writes `LightingChannels = {bInitialized, Static, Dynamic, CompositeDynamic = true}` on both lights. `FG_L2` rebuilt: floor and walls textured and lit.
   Regression test added in `tests/mapgen-tests.js` (140/140 pass).
9. `FG_L4`, `DD_FG_TwoLane`, `DD_FG_Spiral`, rebuilt `FG_S4`: all load with the fixed lights; 64-bit pass.

## Crash capture
No crash of the generated maps. One crash during the session, **not** caused by a map: `forge.find("FG_S0.TheWorld.PersistentLevel.WorldInfo")` (a probe with an object path that does not exist)
crashed the game inside the loader (`DINPUT8.dll+0x1c34b`, read of address C3ACCFF6), report `ForgeMods\crash-20261215-172205.txt` (copy in `<work dir>\crash`). Lua `forge.find` with a
bad path should not be used on a live game; the loader should validate it (not fixed here). The engine writes no log file in this setup (`UDKGame\Logs` only holds old crash dumps),
so all observations come from the bridge and screenshots.

## Not verified
Custom mission menu entry (needs a `Startup_INT.upk` edit, deliberately not done), the `04` nav oracles (`IsBoxOnNavMesh`, `FindPylon` ...: not needed once enemies walked
the whole way), the lighting variant `baked` (stage 2 and 3 already showed it: black), props visually, flying enemies, the mini-map picture (it shows markers only and did not crash),
the native victory path without `forgeprogress`, a hero killing enemies by its own attacks, multiplayer, tower placement limits (F5), camera behaviour (the third-person camera looked
nearly horizontal in every screenshot, not investigated), the `two-lane` and `spiral` maps in 64-bit.
