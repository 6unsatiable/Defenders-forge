# Research 2: navigation / AI pathing for generated maps

Status of every statement: **[proved]** = reproduced by a script in `research/newmaps/scripts/` on real game data, **[read]** = read directly from
package data (class/property/byte dump), **[inferred]** = deduced, **[unknown]** = needs an in-game test (see section 9).
Everything below was read from COPIES of the game packages (decompressed with `server/upk.js` into `D:\ddmaps`); no game file was touched, the game was not started.

## 1. Answer in five lines

1. Ground enemies path on a **navigation mesh (UDK "NavMesh")** stored in the map: one `Pylon` actor + two `NavigationMeshBase` exports (path mesh, obstacle mesh) + a `NavMeshBoundsVolume`. [read]
2. Flying enemies (copters, wyverns, storm demons, phoenix) use **`FlightPathNode` actors** (plain destination points picked from lists), not a ReachSpec search. `ReachSpec` objects in stock maps are leftovers (PlayerStart/FlightPathNode/DropOffPoint specs); ground AI never needs them. [read + inferred]
3. The **NavigationMeshBase binary layout is now decoded** well enough to write one: a script parses 100 % of the tested stock meshes and re-serializes them **byte identical**, and re-derives all derived fields (poly centre/normal/bounds, mesh bounds, vertex->poly lists, edge records for conforming sides) from only vertex positions + polygon vertex lists. [proved]
4. There is **no navigation rebuild at load time** that we can rely on. The nav generator (`GENERATENAVMESH`, `FNavMeshGenerator`-style code, "Completed NavMesh" log) IS compiled into `DunDefGame.exe`, but its entry point is an editor exec command and the editor's script packages (`UnrealEd`, `UDKEditor`) are not shipped. Whether `ConsoleCommand("GENERATENAVMESH")` does anything in a normal game session is **untested** and is the single most valuable experiment (E1). [read + unknown]
5. So the pipeline is: **generate a conforming quad mesh ourselves** (algorithm in section 7), write it as the two `NavigationMeshBase` exports of one `Pylon`, keep the rest of the skeleton from a stock wave map.

## 2. Evidence: what the stock maps contain

Counts of direct children of `TheWorld.PersistentLevel` (script `survey` in the work log; full table reproduced from 100 maps). Examples:

| map | Pylon | NavMeshBoundsVolume | ReachSpec | FlightPathNode | DropOffPoint | CrystalCore | PlayerStart |
|---|---|---|---|---|---|---|---|
| DD_Forest1 (Mistymire) | 1 | 1 | 222 (+28 Forced, +32 Proscribed) | 83 | 7 | 4 | 4 |
| DD_BurningArena (small test arena) | 1 | 1 | 11 | 0 | 0 | 1 | 4 |
| DD_Lev_02 (Tutorial-size map) | 1 | 1 | 90 | 18 | 0 | 1 | 4 |
| DD_Scorched_Arabia | 20 | 5 | 2544 | 307 | 13 | 4 | 4 |
| DD_ShipRuins / DD_TalayMines | 0 in persistent level (ShipRuins keeps its Pylon in the streamed sub-level `DD_ShipRuins_Kismet`) | | | | | | |

* Every playable wave map has a Pylon with a non-empty mesh. Empty meshes (185 bytes each) exist, e.g. `ANTLEE_TOE_1.3.1` Pylon_0 (both meshes empty): that is the minimal valid `NavigationMeshBase`.
* A map may keep its nav in a streamed sub-level (own `Level` object inside the same package): the pylon does not have to be in the persistent level. [read]
* `Default__Pylon`: `ExpansionRadius=2048`, `MaxExpansionRadius=7168` (stock Forest1 uses 7168). One pylon therefore covers at most a circle of radius 7168 around its location; several pylons need `FNavMeshCrossPylonEdge` links (avoid).
* Enemy spawn points are **`Note` actors** (Engine.Note, `Text` e.g. "Spawn Area") referenced by `SeqVar_ObjectList.ObjList` that is wired into `DunDef_SeqAct_EnemyWaveSpawner` (VariableLinks, LinkDesc "SpawnPoints"). Flying spawners (copter) reference `FlightPathNode` actors instead. [read, `DD_Forest1`, `DD_Lev_02`]
* Placement rules observed (`scripts/spawn_vs_navmesh.js`, 2D point-in-polygon against the stock path mesh): PlayerStart: 4/4 inside a path polygon, 74 to 79 units above the polygon; DunDefCrystalCore: 4/4 inside (Forest1), 123 to 174 above; spawn Notes: 49/55 (BurningArena) and 53/56 (Forest1) inside, the rest are flying spawns or portal-only. So: **every spawn Note, PlayerStart and the crystal should sit over a path polygon.** [proved for stock data]

## 3. AI side (class evidence)

All from `UDKGame.upk` / `Engine.upk` class + property tables [read]:

* `DunDefEnemyController` (super `NativeDunDefEnemyController`) owns a `NavigationHandle` (Engine class; `InitNavigationHandle` override in the controller and in `DunDefDragonBossController`). States `Seeking`, `Attacking`, `Hurt`, `MovingAroundBlockade`, `Dormant`. Seeking uses `NavMeshArrivalDistance`, `NavMeshMoveToDestinationOffset`, `NavMeshSpreadMultiplier`, `NavMeshPath_SearchExtent_Modifier`, `WorldInfo.bTreatNavMeshAsPlane`, `CheckDirectReachability` / `CheckIndirectReachability`, `bDoNegativeAggroForUnreachableTargets`, `bForceTargetReachable`, `ObstructionJump`.
* Targets are chosen by aggro (`GetATarget`, `AddToAggro`; heroes, towers, `DunDefCrystalCore`); the destination is then projected onto the mesh and walked with the navmesh path. An unreachable target gets negative aggro, the pawn "has no paths, and is not inside the navmesh!" (exe string) if the pawn is off the mesh.
* `DunDefCustomNode` (super `Engine.Note`, props `LinkedActor`, `LinkedNode`, `CustomData`) and the spawner flags `bNavigateToInitialCustomNode` / `NavigateToInitialCustomNodeID` / controller `InitialMoveToTarget` exist, but **no stock wave spawner in 100 maps has `bNavigateToInitialCustomNode` set** (script `navscan`), CustomData is 999/default nearly everywhere. Custom nodes are NOT needed to guide waves.
* Flying: `DunDefDemonController` (`FlightDestinations`, `CurrentFlightDestination`, `FlightPathNodeConnectionSet`, state `Flying`), `DunDefStormDemonController`, `DunDefPhoenixControllerV3.FlyingNavPoints`, wyvern/copter spawners. `FlightPathNode` actors carry `ConnectionSet` (int), `Group` (name, e.g. `CopterFlightPaths`), `PathList` (usually only a ForcedReachSpec), `MaxPathSize` cylinder, `NavGuid`, `Location`. A flight map needs only these nodes; ReachSpecs between them are optional. [read; ReachSpec necessity inferred]
* `Pylon` props (Engine): `ExpansionVolumes` (array of `NavMeshBoundsVolume`), `ExpansionRadius`, `MaxExpansionRadius`, `bBuildThisPylon`, `bDisabled`, `bImportedMesh`, native `NavMeshPtr`, `ObstacleMesh`, `DynamicObstacleMesh`. `AISwitchablePylon`, `DynamicPylon` exist (runtime obstacle/edge rebuild: `RebuildDynamicEdges`, `RebuildNavigationLinks`, `NavMeshObstacle.RegisterObstacle/UnRegisterObstacle`; these only modify the obstacle mesh at runtime, they do not build a walk mesh).

## 4. Serialization of the Pylon and its meshes

### 4.1 Pylon export (class `Engine.Pylon`, import ref) [read]
Actor header 30 bytes (not 4): `i32 stateNode, i32 stateNode2, u64 probeMask=-1, u16 latent, i32 stackCount=0, i32 offset=-1, i32 netIndex`, then tagged properties, then native tail `i32 pathMeshRef, i32 obstacleMeshRef` (exports `Pylon_N.NavigationMeshBase_a` and `_b`; checked Forest1: tail = 3102, 3103; BurningArena: 0x465, 0x466 = the two NavigationMeshBase exports).
`server/upk.js parseExport` tries property starts 4..28 only, so actors parse as "unparsed" there; call `pk.readProps(buf, 30)` (the research scripts do).
Properties seen (Forest1 `Pylon_0`): `ExpansionVolumes` [ref NavMeshBoundsVolume_0], `ExpansionRadius` 7168.0, `visitedWeight` 10000000, `nextNavigationPoint` (obj), `CylinderComponent`, `NavGuid` (16 byte GUID), `NetworkID` 0, `Location`, `Base` (obj, a BlockingVolume in stock maps, harmless), `Tag` Pylon, `CollisionComponent`.
`nextNavigationPoint` forms one singly linked list over **all** NavigationPoints (Pylon -> PlayerStarts -> FlightPathNodes ...; BurningArena: Pylon_0 -> PS_4 -> PS_5 -> PS_6 -> PS_1 -> null). The list head is NOT stored in `Level` (no aligned reference in the Level tail); it is the one node nobody points to. Keep the chain consistent when adding/removing nav actors.
`WorldInfo` has `bPathsRebuilt = true` in stock maps (Forest1 and BurningArena). Keep it true.

### 4.2 NavigationMeshBase export layout [proved: parse + serialize byte-identical on 4642, 4643, 4644, 4645 (Scorched_Arabia), BurningArena 1125 and obstacle mesh 1126, Forest1 3103]
All little endian. `class = Engine.NavigationMeshBase`, outer = the Pylon, no tagged properties.

```
i32 netIndex            (consecutive numbers like 4561, 4562 in stock; unique small ints are fine, [unknown] whether -1 also works)
FName None              (8 bytes: name index of "None", number 0)   -> empty property list
i32 version = 14
i32 kind               14 = PATH mesh (walkable polys), 0 = OBSTACLE mesh (wall polys)
i32 numVerts;  numVerts x { f32 x,y,z;  i32 n;  u16 polyIndex[n] }      polygons that use the vertex (order not significant)
i32 numEdges;  numEdges x { i32 byteOffset; u16 structSize; FName edgeType }     14 bytes each (see 4.3)
i32 numPolys;  numPolys x {
     i32 nv; u16 vert[nv];                 convex polygon, counter clockwise seen from +Z (path mesh)
     i32 ne; u16 edge[ne];                 indices into the edge table of every edge that touches this poly (empty for the obstacle mesh)
     f32 centre[3];                        = average of the polygon vertices            [proved]
     f32 normal[3];                        = unit Newell normal                         [proved]
     f32 bounds[6]; u8 valid=1             min xyz, max xyz  (see 4.4); 25 bytes
     i32 0; f32 height; i32 0 }            height = 755.0 (path poly), 200.0 (obstacle poly); both constant in all samples
f32[16] identity matrix, f32[16] identity matrix   (128 bytes; identical in every sample)
f32 box[6]; u8 valid                       mesh bounds = union of the poly bounds [proved]; 25 bytes (all zero for an empty mesh)
numEdges x edge payload (33 bytes for a plain edge):
     i32 2; u16 vertA; u16 vertB;           the edge's two mesh vertices
     i32 polyPair = (polyLow << 16) | polyHigh   [proved on 49 edges]
     f32 length, f32 f1, f32 midX, f32 midY, f32 midZ;   length = |B-A|; midpoint of the edge
     u8 0
```
Empty mesh = `netIndex, None, 14, 14|0, 0 verts, 0 edges, 0 polys, 2 identity matrices, zero box` = **185 bytes** (seen in 20+ maps).

### 4.3 Edge table
Header row: `{offset, structSize, FName "FNavMeshEdgeBase"}`. In Forest1 `offset` advances by `structSize`=60 per plain edge (116 for `FNavMeshDropDownEdge`). In the newer-cooked maps (BurningArena, Scorched_Arabia) `structSize` is 76 while the offset still advances by 60 (and 140/136 vs 116/112 for the big types), i.e. the u16 is NOT used to walk the table; both conventions are accepted by the game (both maps ship). Generator rule: `offset = 60 * edgeIndex`, `structSize = 76`, FName = `FNavMeshEdgeBase` (that name MUST exist in the package name table; it does in every stock map).
Other edge types (DropDown payload 89 bytes in Forest1, CrossPylon, SpecialMove, Mantle, CoverSlip, PathObject, BasicOneWay) are not needed for a flat conforming layout and are not decoded.
`f1` (second float): `length + 64` for most conforming 128/64 sized edges (192 for len 128, 128 for len 64); stock T-junction edges show other values. Probably "effective length". [unknown semantics, use `length + 64`]

### 4.4 Bounds
Path poly bounds = vertex bounds, Z extended: `minZ - 20`, `maxZ + 755` where stock clips the top to the ceiling geometry above (stock values 39 / 254 etc. in covered areas). Generator: always `+755` (open sky) or the real clearance of the layout. Obstacle poly bounds = vertex bounds grown by 200 in front of the face (along the normal) and 20 behind it, in X/Y only [proved on 4643/4645].
Obstacle meshes are vertical quads (walls) with normal pointing INTO the walkable area; heights 755 (clipped by ceilings in stock). 4643: footprint x 5824..6912, y -3136..-1920 got 4 walls, each 755 high above the floor z=773, a conforming box around the single path quad of 4642.

### 4.5 What the proof script covers
`research/newmaps/scripts/navmesh_roundtrip.js <decompressed.upk> <export> ...`:
* `parseMesh` / `serializeMesh`: identical bytes for plain-edge meshes (all path meshes whose edge types are only `FNavMeshEdgeBase`, all obstacle meshes). Meshes with DropDown/CrossPylon edges report "not covered".
* `deriveMesh(vertexPositions, polygons, {kind, edgeNameIdx, noneIdx})` rebuilds every field from geometry. Matches stock for: vertex->poly sets, centre, normal, XY bounds, mesh bounds, and (for the 1-poly path mesh) the edge list and floats. For stock meshes with T-junctions (a big poly touching several small ones; 39 of 49 edges in Scorched 4644, 349 of 400 in BurningArena) the stock edge list cannot be reproduced from exact shared sides, which is why the generator uses conforming meshes (every internal side shared by exactly two polygons, same two vertices).
* Edge side orientation (v0->v1) of stock edges is not a fixed function of the polygon winding (23 of 49 reversed): treat as unordered, [unknown] whether the engine cares.

## 5. Flying navigation data
`FlightPathNode`: props listed in section 3; `ReachSpec` (props `Distance`, `Direction`, `Start`, `End` (struct ActorReference = actor ref + 16 byte guid), `CollisionRadius`, `CollisionHeight`, `reachFlags` (1 walk, 2 fly), `PathColorIndex`) and `ForcedReachSpec`/`ProscribedReachSpec` (props `Distance`, `Start`, `End`, radii) reference nodes via `NavigationPoint.PathList`. For a first generated map: copy the 8 to 20 FlightPathNodes of a stock map positioned over the new layout (or none if flying waves are removed from the Kismet wave list). Do not generate ReachSpecs.

## 6. Does the engine rebuild navigation at load time?
* The cooked meshes carry full geometry; the game has no need to rebuild. Evidence that it does not: 185 byte empty meshes ship in playable maps, `bPathsRebuilt=true` is a saved flag, and the exe's rebuild strings (`Paths need to be rebuilt!`, `RebuildPaths`, `BuildPaths*`, `GENERATENAVMESH SHOWMAPCHECK=0 ONLYBUILDSELECTED=0`) are editor commands.
* `DunDefGame.exe` DOES contain the generator: `GenNavMesh`, `GenNavMesh_Markers`, `Completed NavMesh`, `ConvertStaticMeshToNavMesh_NoMeshAssignedToStaticMeshActor`, `NavMeshOutOfDate`, `FNavMeshEdgeBase` and subclasses, `UNavMeshPath_*`, `UNavMeshGoal_*`, `TOGGLEPHYSNAVMESHWALKING`. `Binaries\Win32\Editor\Release\UnrealEdCSharp.dll` and `Engine\EditorResources` exist, but no `UnrealEd`/`UDKEditor` script package and no editor exe: the editor cannot run. `DefaultEngine.ini` still names `UnrealEdEngine=UDKEditor.UDKEditorEngine`.
* Callable from Lua (`forge.call`) UFunctions that matter for tests (found by name, script side): `NavigationHandle.FindPylon`, `GetPylonFromPos`, `GetNearestNavMeshPoint`, `IsBoxOnNavMesh`, `Pylon.CanReachPylon`, `MapInfo.ApplyNavigationMeshChanges`, `EnvironmentVolume.SetSplitNavMesh`, `Controller.InitNavigationHandle`, `WorldInfo.GetNavMeshPathConstraintFromCache`. These are **read-only oracles**: after a generated map loads, `IsBoxOnNavMesh` / `GetNearestNavMeshPoint` on a `DunDefEnemyController.NavigationHandle` tell us offline-free whether our mesh was accepted, without watching enemies.
* `GENERATENAVMESH` through `Console.ConsoleCommand` is unverified (E1). If it works in a game session it would generate the mesh from loaded collision at runtime (then a map could ship with empty meshes + a Lua mod issuing the command), but the result lives only in memory and is probably expensive. Treat as a bonus, not the plan.

## 7. Generation algorithm (JSON layout -> path mesh + obstacle mesh)

Input: a layout with floor tiles on a lattice (cell size `S`, default 128; stock meshes use 64/128/512 sized polygons), per-cell floor Z, walkable/blocked flag, spawn cells, crystal cell, player starts.

1. **Snap**: all gameplay actors (spawn Notes, PlayerStarts, crystal) must be over a walkable cell; Note/crystal height arbitrary above floor (stock: PlayerStart +75, crystal +125..175, Notes up to +2800 for flyers).
2. **Polygons**: one quad per walkable cell, corner order CCW seen from +Z: `(x,y) (x+S,y) (x+S,y+S) (x,y+S)`. Optional merge of whole rows into single long quads **only** when the merged side stays shared with identical vertices on the neighbour (strip merge breaks conformity, so default: no merge). Count: 64x64 cells at S=128 = 4096 polys; Forest1 has 1312, BurningArena 175, so budget ~3000 polys. Polygon vertex count limit: stock max seen 6.
3. **Vertices**: deduplicate lattice corner positions, `z` = floor height at that corner (average of adjoining cells if heights differ; keep adjacent cells within ~40 units height difference, the generator vars default `MaxStepHeight`; larger steps would require DropDown/Mantle edges which we do not emit; make height changes ramps).
4. **Vertex poly lists**: for each poly index in order append to its 4 vertices.
5. **Edges**: iterate polys in index order, sides in order; for side (a,b) shared with a neighbour `q > p`: create edge `{cnt 2, v0=b, v1=a, pair=(p<<16)|q, len=|AB|, f1=len+64, mid=(A+B)/2}`; add its index to `ed` of both polys; header `{off=60*idx, size=76, FNavMeshEdgeBase}`.
6. **Per poly derived**: centre = vertex average, normal = Newell, bounds = vertex bounds with Z `-20 / +755`, `valid=1`, `0, 755.0, 0`.
7. **Mesh trailer**: 2 identity matrices, `box` = union of poly bounds.
8. **Obstacle mesh**: for each walkable side with no neighbour (cell boundary against blocked/outside), emit a vertical quad: bottom edge = the two floor vertices, top = +755, **normal pointing into the walkable cell** (choose the winding so the Newell normal equals the inward side direction), `kind=0`, header ints `14, 0`, no edge table, polygon trailer `0, 200.0, 0`, bounds grown 200 in front and 20 behind (4.4). Share vertices between consecutive walls (stock does). Merge collinear wall segments into long quads.
9. **Pylon**: clone a stock Pylon export, set `Location` to the footprint centre (above floor), `ExpansionRadius = min(7168, 1.05 * half-diagonal)`, new random `NavGuid`, `ExpansionVolumes` = the cloned `NavMeshBoundsVolume` (resize its brush to the footprint, or leave and accept the editor-only inconsistency), `nextNavigationPoint` chain updated, tail = refs to the two new `NavigationMeshBase` exports (path first). Keep `bPathsRebuilt=true` in WorldInfo.
10. **Package surgery**: append two export entries (class import `Engine.NavigationMeshBase`, outer = the Pylon, objectName `NavigationMeshBase_N`), keep the Level `Actors` array consistent (Pylon, NavMeshBoundsVolume stay in it; the two meshes are NOT level actors); name table must contain `FNavMeshEdgeBase` (present in all stock wave maps; clone the skeleton from one and it is there). Prefer a single pylon (no cross-pylon edges).

Validation offline (no game): write the mesh, then parse it again with `parseMesh`, check every polygon is convex and CCW, every edge pair appears in both polys' `ed`, every spawn/crystal point is inside a polygon (2D test as in `spawn_vs_navmesh.js`), and (cheap sanity) that the polygon graph is connected from spawn polygons to the crystal polygon (BFS over `edges`).

## 8. Risks (ranked)
1. **Edge and poly semantics only partly known** (`f1`, the poly `0, 755/200, 0` trailer, `netIndex`, matrix meaning, edge orientation). The engine may reject or mis-walk a mesh whose derived fields differ in a way we did not test; the 1- and 4-poly stock meshes (4642/4643) prove tiny conforming meshes are valid, bigger conforming meshes are untested. Mitigation: ship E3/E4 first.
2. **Corrupt nav data can crash** (native code walks the arrays: out-of-range vertex/edge/poly index, polygon with < 3 vertices, NaN). Validate hard before writing; never emit a poly index >= numPolys.
3. **Obstacle mesh**: unknown whether an empty obstacle mesh + non-empty path mesh is accepted (never seen in stock). Falls back to walls from step 8; if walls are wrong, line-of-sight/obstruction checks (`CheckDirectReachability`) may misbehave, enemies could cut corners.
4. **Pylon radius / `NavMeshBoundsVolume`**: runtime may use `ExpansionRadius` for `FindPylon` (point-in-pylon). Footprints larger than a 7168 radius need several pylons (CrossPylon edges not decoded): cap generated maps at ~14000 x 14000 units (stock maps are smaller).
5. **Dynamic obstacles**: towers/blockades register in the obstacle mesh at runtime (`NavMeshObstacle.RegisterObstacle`, "Blockade" logic in the controller); a mesh without the usual internal structure might break this. Test building towers on the generated mesh.
6. **Flying** waves need `FlightPathNode`s with the right `Group`/`ConnectionSet` as the Kismet wave prefab expects (copter path groups); wrong set = flyers idle.
7. **Level-streaming / multiple Level objects**: if the skeleton map keeps nav in a sub-level (ShipRuins style) the Pylon must be moved with it.
8. `bTreatNavMeshAsPlane` (WorldInfo flag) changes how Z is treated; stock maps do not set it; generated 2.5D maps with ramps should not set it either.

## 9. In-game test plan (not run; game must not be launched by this research task)
Use a COPY of a stock small wave map (`DD_BurningArena` or `DD_Lev_02`) installed through the mission/ForgeMods path, with each variant changing only navigation:
* **E0 baseline**: unmodified copy; confirm enemies reach the crystal; call `forge.call(navHandle, "IsBoxOnNavMesh", spawnLoc, extent)` once to learn the oracle's return values.
* **E1 console generation**: in a stock map, `forge.call(pc, "ConsoleCommand", "GENERATENAVMESH SHOWMAPCHECK=0 ONLYBUILDSELECTED=0")`; read log for `GenNavMesh` / `Completed NavMesh` or "Unrecognized command". If it works, repeat on the map of E2 (empty meshes).
* **E2 empty meshes**: replace both Pylon meshes by the 185-byte empty mesh. Expect "has no paths, and is not inside the navmesh!" in the log, enemies idle at spawn. Establishes the failure signature.
* **E3 one-quad mesh**: path mesh = the single 4-vertex quad of stock `4642` re-positioned over the map's main ground (z from the real floor), empty obstacle. Enemies spawned inside it should walk to the quad edge toward a target on it.
* **E4 conforming grid**: full generator output for the stock map's footprint (grid over the real floor), obstacle from walls. Compare enemy path with E0, check no crash, `IsBoxOnNavMesh` true over spawn cells and crystal.
* **E5 variants**: (a) obstacle mesh empty, (b) `f1 = length`, (c) `netIndex = -1`, (d) merged rows, to learn which assumptions matter.
* **E6 flyers**: waves with copters on a map where `FlightPathNode` list was replaced by generated nodes.
* **E7 towers**: build a tower and a blockade on the generated mesh, check re-pathing and the `MovingAroundBlockade` state.
Observation tools: DD log (`NavMesh`/`path` lines), damage meter / dashboard to see whether enemies reach the crystal, `forge.call` oracles from section 6.

## 10. Files
* `research/newmaps/scripts/navmesh_roundtrip.js`: parse/serialize/derive library + CLI (`node navmesh_roundtrip.js <dec.upk> <export...>`, exports are 1-based export numbers; 4642-4645 in `DD_Scorched_Arabia`, 1125/1126 in `DD_BurningArena`, 3102/3103 in `DD_Forest1`).
* `research/newmaps/scripts/spawn_vs_navmesh.js`: spawn/crystal/PlayerStart containment check.
* `D:\ddmaps\*.dec.upk` (scratch, outside the game folder): decompressed copies used here.
