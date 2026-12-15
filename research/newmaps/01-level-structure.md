# 01 - Level structure of a stock Dungeon Defenders wave map

Scope: what a cooked DD1 map package (UE3, file version 679 / licensee 2) contains, how the Level / WorldInfo / actor list /
Kismet are serialized, and which parts are skeleton (keep) and which are content (replace) when we generate maps.
Everything below was read from the game's own packages with `server/upk.js` + the scripts in `research/newmaps/tools/`
(nothing was written into the game folder; the game was not started). Scratch copies live in `D:\ddmaps\` (my files: `*.unpacked.upk`, `pkgindex.json`, `startup_catalog_r1.json`, `cat_*.json`).

Evidence labels: **[V]** verified by parsing and a consistency check (an offset chain that ends exactly on the next field / export end, a
ref that resolves to the right class, or a minimal map that parses to its last byte). **[I]** inferred (pattern fits, not proven). **[?]** unknown.

Reference maps used (all in `UDKGame\CookedPCConsole\`, extension is `.upk`; the mission list says `.udk`, see 7):
| Map | Why |
|---|---|
| `DunDefEntry.upk` (3,091 B, 14 exports) | smallest Level in the game: the exact minimal layout of every native block |
| `EmptyRoom.upk` (21,826 B, 24 exports) | smallest Level that also has BSP (8 ModelComponents), a light and lightmaps |
| `DD_Entryway_03.upk` (22.7 MB, 3,673 exports) | **primary reference wave map**: campaign mission 2, DunDefCrystalCore, Forge, waves (FinalWaveNumber=6), `GameInfoClasses=[UDKGame.Main, DunDefSpecial.GameInfo_OgreAlly]` |
| `DD_TreeofLife.upk` (19 MB, 3,333 exports) | smaller, newer prefab layout, but it is the **Competitive (PvP) variant** (`GameInfo_Competitive`, "reach the Score Limit"); used for comparison only. `DD_TreeofLife_Campaign.upk` is the campaign one |

Note on the choice: there is no tiny wave map. The real packages are 17-30 MB because of embedded geometry, textures, sounds and
lightmaps; the logic skeleton itself is under 1 MB. `DD_Entryway_03` is the best skeleton donor (crystal, forge, treasure chest, djinn, wave billboards, 4 prefab sequences).

## 1. Package container

### 1.1 Header (raw file, little endian) [V]  (`tools/header.js`)
```
0x00 u32  tag 0x9E2A83C1
0x04 u16  file version 679     0x06 u16 licensee version 2
0x08 i32  TotalHeaderSize      (= end of the Depends table = offset of the first export's data when uncompressed)
0x0C FString FolderName ("None")
     u32  PackageFlags  raw 0x228A0009 ; after decompress() clears 0x02000000 -> 0x208A0009
          (0x1 AllowDownload, 0x8 Cooked, 0x20000 Map, 0x80000 + 0x800000 + 0x20000000 as found; copy from a donor map)
     i32  NameCount, NameOffset(125), ExportCount, ExportOffset, ImportCount, ImportOffset, DependsOffset
     i32  ImportExportGuidsOffset(=TotalHeaderSize), ImportGuidsCount(0), ExportGuidsCount(0), ThumbnailTableOffset(0)
     u8[16] Guid
     i32  GenerationCount(1) then per generation {ExportCount, NameCount, NetObjectCount}
     i32  EngineVersion 6262, CookerVersion 105
     i32  CompressionFlags 2 (LZO) , i32 ChunkCount, then ChunkCount x {UncompOffset, UncompSize, CompOffset, CompSize}
     i32  PackageSource, i32 AdditionalPackagesToCook(0)
```
* Cooked maps are **chunk-compressed LZO**: the name/import/export/depends tables start at uncompressed offset 125 and are inside chunk 0
  (so grepping the raw `.upk` for names finds nothing). Chunks are ~700 KB and are cut on export boundaries: DD_TreeofLife chunk 1 is exactly
  the Level export (uncompOff 719359, size 1,496,802). `upk.js decompress()` produces the equivalent uncompressed package (clears flag 0x02000000,
  zeroes the chunk table); that is what the tool already round-trips for `Startup_INT.upk`, so **writing uncompressed packages is the proven path**.
* `NetObjectCount` of generation 0 = highest NetIndex used + 1 (DunDefEntry: 17 for 14 exports; TreeofLife: 3962; every actor/object stores its own NetIndex, see 3.2).
* Decompression of one map takes ~0.5 s (`node tools/outline.js <game .upk>` works straight from the game folder, in memory only).

### 1.2 Tables [V]  (`tools/exporttable.js`)
* **Name table**: `i32 len` (+latin1 incl. NUL; negative = UTF-16) + `u64` flags (0x0007001000000000 for normal names). 92 names in DunDefEntry, 2,216 in Entryway.
* **Import entry (28 B)**: `PackageName(8) ClassName(8) Outer(i32) ObjectName(8)`; an FName is `{i32 nameIndex, i32 instance+1}`. Class imports: `Core Class <outer package> <ClassName>` e.g. `-3 Core Class outer=-17 Level`.
* **Export entry (68 + 4n B)**: `Class Super Outer (i32 x3)  Name(8)  Archetype(i32)  ObjectFlags(u64)  Size Offset ExportFlags NetObjectCount[n] Guid(16) PackageFlags(u32)`.
  Class: negative = import (`-2` -> CylinderComponent), 0 = the export is itself a Class. Outer: export index, 0 = top level, negative = import.
  Archetype: import ref (`Engine.Default__StaticMeshActor.StaticMeshComponent0`, `DunDefKismetPrefabs.Prefab_...`) or 0.
  ObjectFlags seen: `0x0007000100000000` (normal), `0x0207000100000000` (actors, adds RF_HasStack = the 30-byte state frame, see 3.2),
  `0x0007000400000000` + ExportFlags 1 (ForcedExport) for the root Package export which also carries Guid + PackageFlags.
* **Depends table**: one i32 per export (all 0 in the maps seen: `count 0`), 4 bytes x ExportCount, ends at TotalHeaderSize.
* Export order in cooked files is by **class name** then path (CylinderComponent, DunDef_SeqAct..., DunDefMapInfo, Level, Model, Package, PlayerStart, Polys, SeqAct_Gate ...). Not a load requirement as far as known [I].
* Top-level objects: `TheWorld` (class World, outer 0), `TheWorld.PersistentLevel` (Level), plus *embedded content packages* (see 6). The map's own Package export (`DunDefEntry`, class Package) sits at outer 0.

### 1.3 Resolution of imports
`pkgindex.json` (tools/pkgindex.js over all 191 packages) shows: every non-script package a stock wave map imports is a top-level
package of **`Startup_INT.upk`** (242 MB, 427 top-level packages, 164,341 exports), which the engine has loaded before any map:
Entryway imports `DunDefKismetPrefabs, DunDefMisc, DunDefPlayers, DunDefCrystalCoreArch, ForgeArch, EnemyOgre, SpiderArchetypes, JordansGameplay_Assets, Summit_Geo ...` (all in Startup_INT) plus the script packages `Core`, `Engine`, `UDKGame`.
Across all 171 world files only 7 imports point somewhere else (`DunDef_CDT_Update8`, `VoidBowfixed`, `HalloweenEnemies` ... = other startup-less DLC files).
So **a generated map may import anything in Startup_INT / Engine / UDKGame without shipping it**. Everything else must be embedded (copied into the new package).

## 2. Level, World, WorldInfo

### 2.1 World export (`TheWorld`, 140 bytes) [V for layout, I for meaning of the floats]
```
 0  i32 NetIndex
 4  FName None  (empty tagged-property list)
12  i32 PersistentLevel ref (export index of TheWorld.PersistentLevel)
16  i32 0
20  4 x FBoxSphereBounds-like records of floats (origin xyz, junk "extent", radius): level bounds cache
    DunDefEntry: all zero / 10000.0 placeholders (so the engine does not need real values)
```
Safe recipe: copy the 140 bytes from `DunDefEntry` and patch NetIndex, the `None` name index and the Level ref. (The engine recomputes bounds.) [I]

### 2.2 Level export (`TheWorld.PersistentLevel`, class Level) [V]  (`tools/levelfull.js`, `tools/level.js`)
Offsets are inside the export; examples: DunDefEntry (163 B, the minimal form), DD_Entryway_03 (523,816 B), DD_TreeofLife (1,496,802 B).
```
 0   i32  NetIndex
 4   tagged props: only LightmapTotalSize (FloatProperty) in big maps, none in DunDefEntry, then FName None   -> propEnd 12 or 40
 +0  i32  owner = ref to the Level itself (TTransArray owner)
 +4  i32  Actors.Count ; then Count x i32 object refs                       (Entryway 357, TreeofLife 250, DunDefEntry 3)
          slot 0 = WorldInfo, slot 1 = 0 (the stripped builder brush), then all placed actors in editor order
     FURL  { FString Protocol "unreal", Host "", Map "<stale editor name>", Portal "", i32 OpCount(0), i32 Port 7777, i32 Valid 1 }
          (Map is the name of the map the editor had open: DunDefEntry says "TestMap", Entryway/TreeofLife say "DunDefEntry". Irrelevant at run time.)
     i32  Model ref (TheWorld.PersistentLevel.Model_N, a Model, 0 polys in DunDefEntry)
     i32  ModelComponents.Count, refs      (0 in Entryway/TreeofLife/DunDefEntry, 8 in EmptyRoom = BSP lightmap pieces)
     i32  GameSequences.Count, refs        (1: Main_Sequence)
     TMap TextureToInstancesMap: i32 count, each { i32 Texture2D ref, i32 n, n x 20 B FStreamableTextureInstance (sphere xyz+radius, texelFactor) }
          Entryway 95 textures / 691 instances, TreeofLife 79 / 1447, DunDefEntry 0.   (texture-streaming hints; may be empty)
     CachedPhysBSPData : i32 ElementCount(1), i32 ByteLen, ByteLen bytes of PhysX cooked data ("NXS\1MESH..."): the BSP collision. DunDefEntry: (1, 0).
     CachedPhysSMDataMap : i32 count, each 20 B { i32 URB_BodySetup ref, FVector Scale3D, i32 index into the store }  (Entryway 61, TreeofLife 65, DunDefEntry 0)
     CachedPhysSMDataStore + CachedPhysPerTriSMDataMap + CachedPhysPerTriSMDataStore : variable PhysX blobs ("NXS\1CVXM ... ICE\1CLHL"),
          entry framing is [i32 x][i32 ne][i32 len][len bytes] with x mostly 1 (16 once) - NOT fully decoded [?]. 12 bytes of zeros when empty (3 x count 0).
          Entryway: 389,218 B; TreeofLife: 484,416 B. An empty level needs exactly: SMDataStore count 0, PerTriMap count 0, PerTriStore count 0.
     i32[3] CachedPhysData versions: {BSP, StaticMesh, PerTri} = {0|0x02080390, 0x02080390, 0}  (0x02080390 = PhysX 2.8.3 cooker version) [I]
     6 x i32 NavListStart, NavListEnd, CoverListStart, CoverListEnd, PylonListStart, PylonListEnd   (actor refs; first/last NavigationPoint in the nextNavigationPoint chain)
          verified: Entryway NavList=Pylon#2192 .. FlightPathNode#902, Pylon list = Pylon#2192 ; DunDefEntry NavList = PlayerStart#7 .. PlayerStart#7
     trailer: i32 0, i32 flag (0 = nothing follows; 1 = precomputed data follows)
          flag=1 payload: an FBox (6 floats, here the whole-level bounds) and run-length compressed precomputed VISIBILITY cells (Entryway 48,771 B, TreeofLife 967,161 B). [I]
          DunDefEntry and EmptyRoom: the 8 bytes are `0 0` -> no precomputed visibility. Dropping it is legal; the engine then draws everything it frames (no PVS culling).
```
The unparsed middle block (PhysX caches) is skipped in `levelfull.js` by searching for the version triple + nav heads, validated against the actor list (finds the right place in all 4 maps tested).
**Minimal valid Level = DunDefEntry's 163 bytes** (see `tools/hex.js ... DunDefEntry.upk 4 0 163`): `[NetIndex][None][owner][3 actors][URL][Model][0][1 seq][0 textures][1,0][0][0][0][0][0, 0x02080390, 0][NavStart,NavEnd][0,0][0,0][0,0]`.

### 2.3 WorldInfo + DunDefMapInfo [V]  (`tools/outline.js` prints both)
WorldInfo is an actor (30-byte head, 3.2). Entryway properties (non-default only, all tagged): `bPathsRebuilt, bHasPathNodes (true), TimeSeconds,
PackedLightAndShadowMapTextureSize=512, VisibleGroups (editor layer names), Title="DD_Entryway_03", Author, MyMapInfo -> DunDefMapInfo_0, KillZ=-1200, BookMarks, ClientDestroyedActorContent[], DefaultPostProcessSettings (struct: Bloom_Scale, DOF_*, Scene_Desaturation, Scene_HighLights, Scene_MidTones, Scene_Shadows)`.
`GameTypesSupportedOnThisMap` is only set on Competitive maps (-> `UDKGame.GameInfo_Competitive`).
**`DunDefMapInfo`** (a plain object *inside* WorldInfo: path `WorldInfo_5.DunDefMapInfo_0`) is where the game mode lives:
```
GameInfoClasses = [UDKGame.Main, DunDefSpecial.GameInfo_OgreAlly]   (ArrayProperty of 2 class imports)
WaveToStartAt=2, MaxTowerUnits=80, WaveScoreMultiplier=1.2, DefaultMissionObjectiveText="Defend the Eternia Crystal!",
GameStatsUITemplate -> DunDefStatUI.UI.GameStatsUI, PIEDifficulty=EGD_RUTHLESS, bForceAlternateEnemyGroupScaler, AlternateEnemyGroupScalerMultiplier=0.52,
NavMeshGen_StepSize=40, NavMeshGen_MinPolyArea=750
```
DunDefEntry's version has only `IsGameplayLevel=false, bDelayedStart=true` (a menu level). Frostdale-style "no game mode" maps (see PROJECT_STATUS) are the ones with no GameInfoClasses.

## 3. Actor serialization

### 3.1 What is in `Level.Actors` (Entryway, 357 slots) [V]
`BlockingVolume 130, Note 45, Emitter 39, AmbientSound 23, FlightPathNode 23, SkeletalMeshActor 17, LensFlareSource 17, DunDefTowerAllowanceVolume 14,
DunDefTowerPreventionRadius 6, DunDefTowerPreventionVolume 6, PlayerStart 5, CameraActor 5, DunDefWaveBillboard 4, DunDefEnemyTargetingPreventionVolume 3,
StaticMeshActor 3, StaticMeshCollectionActor 3, StaticLightCollectionActor 2, WorldInfo, Pylon, LightmassImportanceVolume, PhysicsVolume, NavMeshBoundsVolume, DunDefMiniMap,
DunDefCrystalCore, HeightFog, DunDefForge, DunDefTreasureChest, DunDefDjinnManager (1 each), null slot 1`.
TreeofLife: `AmbientSoundMovable 38, Emitter 88, LensFlareSource 30, FlightPathNode 29, StaticMeshActor 7, StaticMeshCollectionActor 7, PlayerStart 6, DunDefCustomNode 6, DunDefTowerPreventionRadius 7, BlockingVolume 8, ...`.
Note that the *visible level* is almost entirely `StaticMeshCollectionActor` (100 components each, see 3.4), not individual StaticMeshActors.

### 3.2 Export byte layout [V]
| Kind | Head | then |
|---|---|---|
| Actor (`ObjectFlags & RF_HasStack`) | **30 bytes**: `i32 Node` (= the actor's Class import, e.g. -163 StaticMeshActor), `i32 StateNode` (same), `u64 ProbeMask = -1`, `u16 LatentAction` (varies, ignore), `i32 StateStackCount 0`, `i32 Offset -1`, `i32 NetIndex` | tagged properties ... `None` |
| Component | 8 bytes: `i32 0`, `i32 NetIndex` | tagged properties ... `None`, then class-specific tail (e.g. 4 zero bytes for StaticMeshComponent) |
| Plain object (Level, Model, Sequence, SeqVar_*, DunDefMapInfo) | 4 bytes: `i32 NetIndex` | tagged properties ... `None` (+ native tail) |
| StaticMeshCollectionActor / StaticLightCollectionActor | 4 bytes: `i32 -1` | props, then native tail (3.4) |

NetIndex values are unique per package and < generation NetObjectCount. Because a property list ends in the 8-byte `None` FName and the export `Size`
is exact, an object can be replaced by any buffer of the right shape without touching other exports, **except** that every later export's `Offset` must be recomputed (the writer must re-lay-out the file; `upk.js` already knows `sizePos`).

Properties are `Name(8) Type(8) Size(i32) ArrayIndex(i32) [StructName(8) | EnumName(8) for Struct/Byte] value`. Examples read directly:
```
PlayerStart_0  : CylinderComponent=#143, NavGuid=Guid(16B), NetworkID=1, Location=Vector, Rotation=Rotator(pitch,yaw,roll in 65536/rev), Base=ref, Tag=PlayerStart,
                 CollisionComponent=#143, nextNavigationPoint=ref, visitedWeight=10000000
DunDefCustomNode (TreeofLife spawn point): Location, Rotation, DrawScale3D, Tag   (Entryway uses `Note` actors with a Text prop as spawn points instead)
Pylon_0        : ExpansionVolumes=[NavMeshBoundsVolume ref], nextNavigationPoint, CylinderComponent, NavGuid, Location, Base, + 8-byte native tail  (navmesh owner)
FlightPathNode : PathList=[refs to other FlightPathNodes], nextNavigationPoint, MaxPathSize{Radius,Height}, NavGuid, NetworkID, Location   (flyer paths)
StaticMeshActor: StaticMeshComponent=#c, Location, Rotation, DrawScale, DrawScale3D, Tag, CollisionComponent=#c
StaticMeshComponent (child, outer = the actor): StaticMesh=ref, Materials[], LightingChannels, bAcceptsLights..., TranslucencySortPriority, Rotation ; archetype = Engine.Default__StaticMeshActor.StaticMeshComponent0
BlockingVolume : Brush=#Model_n, BrushComponent=#.., Location, bBlocksTeleport, CollisionComponent
LightmassImportanceVolume / NavMeshBoundsVolume : Brush, BrushComponent, Location (their Model_n are tiny 1-brush Models exported under the volume)
DunDefMiniMap  : OrigMapTexWidth/Height, MiniMapCenterTexCoords, MiniMapDistanceScale, MiniMapBackgroundTexture=DD_DLCMinimaps.minimap_*, MiniMapScale, MiniMapIconScale, Location
DunDefCrystalCore: CollisionMesh=StaticMeshComponent, Core/Victory/Build/LowHealth ParticleEffect=ParticleSystemComponents, CoreLight=PointLightComponent,
                 DescriptiveName="Crystal Core", Location, MyAdditionalComponentInfos[]  (6 child components; archetype ForgeArch/DunDefCrystalCoreArch family)
Note           : Text (StrProperty), Location   -- used as editor labels AND as enemy spawn points (referenced from SeqVar_ObjectList.ObjList)
```
`tools/props-cli.js map.upk <exportIndex|pathRegex>` prints any of them.

### 3.3 Navigation chain [V]
Every NavigationPoint (PlayerStart, Pylon, FlightPathNode, DunDefCustomNode?) has `nextNavigationPoint` forming one singly linked list; `Level.NavListStart/End` hold its first/last
element (Entryway: Pylon#2192 -> ... -> FlightPathNode#902; TreeofLife: Pylon#2083 -> PlayerStart#1679 -> ... -> FlightPathNode#337), `PylonListStart/End` = the Pylon.
Generated maps need: a Pylon + NavMeshBoundsVolume (+ cooked `NavigationMeshBase` exports; 2 in BurningArena, see 5) **or** `bPathsRebuilt/bHasPathNodes` with only PlayerStarts and FlightPathNodes (DunDefEntry shape).
Whether enemy ground pathing works without a baked navmesh is **[?] and the biggest gameplay risk** (see test plan T4).

### 3.4 StaticMeshCollectionActor (how the real geometry is stored) [V layout, I semantics]
Props: `StaticMeshComponents` (Array of refs, 100 per actor in TreeofLife, last one fewer), `CreationTime`, `Tag`. Then a **native tail of exactly 64 bytes per component** (6400 B for 100):
an FMatrix (4x4 float, rotation/scale in the upper 3x3, translation in row 3, `1.0` in [3][3]) = the component's LocalToWorld. The components are plain
StaticMeshComponents whose outer is the collection actor. StaticLightCollectionActor is the same for PointLightComponents (6400 / 5632 B tails).
=> **a generated level can use plain StaticMeshActors (30-byte head, one component each, Location/Rotation/DrawScale3D)**; collection actors are only a cooker optimisation.

### 3.5 Model / BSP / Polys [V for the empty form]
`Model_N` and `Polys_N`: DunDefEntry has the empty forms (Model 164 B, Polys 24 B). Model layout: `NetIndex, None, FBoxSphereBounds(28 B zeros), then bulk arrays as {i32 elemSize, i32 count}: Vectors(12) Points(12) Nodes(64) Surfs? ... Polys ref (offset 88 in the 164-byte form = ref to Polys_0), LeafHulls(4) Leaves(4), RootOutside=1, Linked=0, ... LightingGuid(16 B)`.
Real BSP (EmptyRoom's 7,668 B Model_0 + 8 ModelComponents) is only needed for builder brushes; we do not need BSP. Volumes keep tiny 1-brush Models (Model_3 of a BlockingVolume etc.), which a generator may emit by copying a donor volume's Model + BrushComponent.

## 4. Kismet (waves, victory, crystal) [V]  (`tools/kismet.js`)
The Level's `GameSequences[0]` = `Main_Sequence` (class Sequence, outer = Level). Its `SequenceObjects` array holds every top-level node; sub-sequences have their own `SequenceObjects`.
Entryway: 4 prefabs under `Main_Sequence.Prefabs` (class `PrefabSequenceContainer`, whose `SequenceObjects` -> 4 `PrefabSequence`):

| Prefab instance (export) | Archetype (import from `DunDefKismetPrefabs`, i.e. Startup_INT) | Role |
|---|---|---|
| `Prefab_PerLevelStartup_Seq` | `...Prefab_PerLevelStartup.PrefabSequence_2` | level start, tutorial spawners (GoblinSpawner, DarkElfSpawner), Cinematics |
| `Prefab_PerLevelWaveSpawners_Seq` | `...Prefab_PerLevelWaveSpawners.PrefabSequence_3` | the real spawners: OgreSpawner, SpawnEast/South/West (+_0/_1), SpiderSpawns, SharkmenSpawns, DjinnSpawns_0, RespawnChests |
| `PrefabSequence` (#2189) | `...Prefab_CoreGameplayCycle.PrefabSequence_22` | **core wave cycle** (name varies: TreeofLife calls it `Prefab_CoreGameplayCycle_Seq`) |
| `PrefabSequence_0` (#2190) | `...Prefab_CoreVictoryEvent.PrefabSequence_6` | victory / next-level event |

* Most prefab child objects are **delta-serialized against their archetype**: e.g. every `SeqVar_Named` in the cycle is a 40-byte export (`NetIndex` + `None`) because `FindVarName`/`ExpectedType` come from `DunDefKismetPrefabs.<prefab>.<path>`. Copying the Kismet therefore means copying
  the exports **with their archetype imports intact** (the import table entries `DunDefKismetPrefabs...` must exist in the new package; they resolve through Startup_INT). Entryway imports 400 objects from DunDefKismetPrefabs.
* CoreGameplayCycle (TreeofLife dump): `RemoteEvent` -> `DunDef_SeqAct_SetWaveNumber` -> `ResetEnemyWaveEntries` + `ActivateRemoteEvent("DoWaveSpawning")`; `DunDef_SeqCond_IsInCombatPhase`; sub-sequences `DoScaleWavesForPlayers`
  (3x `DunDef_SeqAct_ScaleFloatForPlayerCount`) and `Core_WaveSkipping/ScaleWaveValues_0`. Wave spawners listen for `DoWaveSpawning`.
* **Per-map tuning lives in `SeqVar_*` objects directly under Main_Sequence** (Entryway values): `FinalWaveNumber=6, waveNumber=1, FirstWaveBuildTime=60, Build Time=60, MinimumBuildTime=10, BuildTimeDecreasePerWave=0.92, EnemyNumMultiplier=1, WaveGroupNumMultiplier=1, WaveIntervalMultiplier=1,
  EnemyNumbersIncreasePerWave=1.33, GroupIncreasePerWave=1.2, WaveIntervalDecreasePerWave=0.91, MinimumWaveIntervalMultiplier=0.5, EnemyDifficultyIncreasePerWave=0.2, GlobalTreasureChestNum=4,
  GlobalTreasureChestArchetype=#-390 DunDefArchetypes.BasicTreasureChest_Area1, CrystalCoreActor = #806 (the DunDefCrystalCore actor), RightDoorList/LeftDoorList/DoorBlockingVolumes/GlobalTreasureChestSpawnLocations (SeqVar_ObjectList)`.
  These are the knobs `maps.lua` already pokes through `Main.SetFinalWaveNumber`. `CrystalCoreActor` is a **direct object reference to the crystal actor**: the one place Kismet is bound to an actor by ref.
* Enemy definition per spawn group: `DunDef_SeqVar_EnemyWaveEntries.EnemyWaveEntries` = array of 968-byte tagged structs {`EnemyTemplate` = import e.g. `DunDefArchetypes.EnemyGoblin`, `NumberOfEnemies` (float, 1.26), `SpawnInterval`, `MinimumMasterWaveForThisGroup`, `MaximumMasterWaveForThisGroup`, `DifficultySetOffset`, `DisableGroupDuplication`, runtime fields Executed/Active/NextSpawnTimer...} (Entryway `EnemySpawnerSouth`: 9 entries, 8,760 B). **This is how a map defines its enemies and wave pacing, with no UnrealScript.**
* Spawn points: each `DunDef_SeqAct_EnemyWaveSpawner` has VariableLinks `Wave Entries`, `SpawnPoints` (-> `SeqVar_ObjectList.ObjList` = refs to **Note** actors in Entryway / **DunDefCustomNode** in TreeofLife), `Latest Enemy Spawned`; outputs `Began Spawning, 25/50/75/100% Killed, Spawned Enemy`.
  `DunDef_SeqAct_BasicActorSpawner` (e.g. ogre/wyvern boss) takes a spawn point too. 15 spawners in Entryway, 6 in TreeofLife.
* Other top-level Main_Sequence nodes: `SeqEvent_LevelLoaded` (bClientSideOnly, -> PlaySound ambience, MultiLevelStreaming), `SeqEvent_PlayerSpawned`, `DunDef_SeqEvent_PlayerLeft`, `DunDef_SeqEvent_SkipToWave` (-> remote event `DoWaveSkipping`), `SeqAct_PlayMusicTrack` (remote events `PlayCombatMusic/PlayBuildMusic`), `DunDef_SeqCond_ShowTutorial`/`IsDemoMode`, `SurvivalFamiliar`/`EndSurvivalFamiliar` sequences, `DunDef_SeqVar_LocalizedString`s ("Final Wave!", "Boss Wave!", "Level Victory").
* maps.lua notes ("CrystalArea1 ... no `Prefab_CoreGameplayCycle` / `PerLevelWaveSpawners` in its Main_Sequence ... every PlayerStart bEnabled=false ... Kismet is driven by remote events") match: a map is a *wave map* **iff** these two prefabs + the `DoWaveSpawning` remote-event wiring exist in Main_Sequence.
* Detection: export *names* vary (`Prefab_CoreGameplayCycle_Seq` in TreeofLife/Lev_02/Forest1, plain `PrefabSequence` in Entryway/Lev_04/Ramparts), so match on the **archetype** (`DunDefKismetPrefabs.Prefab_CoreGameplayCycle.*`). Checked on 8 campaign maps (Lev_02, Lev_04, Entryway_03, TheRamparts, Forest1, TreeofLife_Campaign, Oasis, HallOfHeroes): all instance all of CoreGameplayCycle, PerLevelWaveSpawners, PerLevelStartup (+ CoreVictoryEvent except Oasis/HallOfHeroes). Oasis/HallOfHeroes carry a lighter prefab copy (62 instead of ~330-390 objects of the cycle).

## 5. Baked / non-gameplay data and sizes (Entryway, 32.9 MB unpacked)
`LightMapTexture2D` (DirectionalMaxComponent0_n / NormalizedAverageColor0_n, 699,573 B each in Tree, 6+6 of them = 8.4 MB), `Texture2D` streaming mips, `SoundNodeWave` (66 sounds, 9.6 MB in Entryway),
StaticMesh/Material/Texture of the *map's own art* (TreeOfLife_geo 2.8 MB, TreeofLife_PC 1.5 MB ...), `NavigationMeshBase` (2 exports, ~80 KB in BurningArena), `RB_BodySetup` (per mesh), `ReachSpec`, the PhysX caches (0.4-0.5 MB) and visibility (0.05-1 MB) described in 2.2.
Per top-level package breakdown: `tools/pkgsplit.js` or the last lines of `tools/outline.js` (TreeofLife: `TheWorld` 1,880 objects / 4.2 MB, `TreeOfLife_geo` 453 / 2.8 MB, audio 4.4 MB, lightmaps ~8 MB).

## 6. Embedded vs imported content
Maps are *seek-free*: objects that the cooker could not guarantee to be resident are **copied into every map** as exports under their original package names
(TreeofLife has exports under `DunDefArchetypes, DunDefProps, DunDefSounds, DunDefVFX, DunDefVFX2, DunDefMiniMaps, BaseMaterials, DunDef_Brook_ChurchGraveyard...` and its own art packages `TreeOfLife_geo, TreeofLife_PC, Tree_Life`).
Objects that live in Startup_INT stay imports. `startup_catalog_r1.json` (all 427 startup packages): **only 757 StaticMeshes, nearly all weapons/armour/props/crystal cores** (`DunDefCrystalCores` 37 meshes + 44 materials, `DunDefGoal`, towers, `MiscProps_Jordan` 22), 3,256 materials, 4,890 textures, and **no level art** (`DD_Lev_02_Geo`, `Arabia_Geo`, `Summit_Geo` are textures/materials only).
Guaranteed primitives: `Engine.upk` -> `EngineMeshes.Cube`, `EngineMeshes.Sphere`, `EngineMaterials.DefaultMaterial`, `EngineMaterials.DefaultDiffuse` (+ `NodeBuddies` icons).
Consequences for generation:
1. **Greybox / "AI-authored layout" maps can be built with imports only**: Cube (scaled, `DrawScale3D`) + a material from Startup_INT or EngineMaterials. No copied art, tiny package.
2. Real art (walls, floors, trees) must be copied from donor maps (StaticMesh exports reference their RB_BodySetup, materials and textures through *bulk native data*, so the copier needs a StaticMesh/Material/Texture2D reference rewriter - research item 02/03 territory).
3. The game never needs `.tfc` for these; textures in map packages are inline mips or point at `*.tfc` (CharTextures*.tfc are character textures).

## 7. How the game finds the map file [V partly]
`LevelFileName="DD_Entryway_03.udk"` in `CampaignLevelEntries` (see `server/missions.js`), `DefaultEngine.ini`: `MapExt=udk`, `SeekFreePCPaths=..\..\UDKGame\CookedPC`, `CachePath=..\..\UDKGame\CookedMods` (empty folder, `CacheExt=.upk`).
No `.udk` exists anywhere under the game; every map is a `.upk` in `UDKGame\CookedPCConsole\`. maps.lua already loads unlisted maps with `LoadLevel("X.udk")` (CrystalArea1, EmeraldCity) so **a new `UDKGame\CookedPCConsole\<Name>.upk` should be loadable as `<Name>.udk`** [I; test T1].
A mission entry (`missions.js` custom entry) then gives it a menu tag, game mode, difficulty and rewards.

## 8. Skeleton (keep) vs content (replace)
Classification of the exports of DD_Entryway_03 (counts from `data/outline-DD_Entryway_03.txt`):

| Group | Objects | Decision |
|---|---|---|
| **Container** | header, tables, `World` (140 B), `Level` (native blocks), root `Package` | regenerate; Level body per 2.2 with empty physics/visibility/texture-streaming |
| **Game logic skeleton** | `WorldInfo` + `DunDefMapInfo` (GameInfoClasses, WaveToStartAt, MaxTowerUnits, objective text); `Main_Sequence` and **all** Seq*/Sequence/Interp* objects (1,180 in Entryway: prefabs, EnemyWaveSpawner/EnemyWaveEntries, SeqVar_Named/Float/Int/ObjectList, remote events, PlaySound/Music); their archetype imports | **KEEP verbatim** (clone), then patch the few ref-bearing props (3 below) and tune the SeqVars |
| **Gameplay actors** | `DunDefCrystalCore` (+6 components), `DunDefForge`, `DunDefTreasureChest`, `DunDefDjinnManager`, `DunDefWaveBillboard` x4, `PlayerStart` x5, spawn `Note`s, `DunDefTowerPreventionRadius/Volume`, `DunDefTowerAllowanceVolume` (14) , `DunDefEnemyTargetingPreventionVolume`, `DunDefMiniMap`, `PhysicsVolume`, `BlockingVolume` (130: doors/walls/kill-box) | **KEEP the class set, re-place** (Location/Rotation/Brush). Probably needed [I]: 1 CrystalCore (Kismet `CrystalCoreActor`), >= 1 PlayerStart, spawn Notes/CustomNodes, TowerAllowance/Prevention volumes (where towers may be built), doors/chests if Kismet refs them |
| **Navigation** | `Pylon`, `NavMeshBoundsVolume`, `FlightPathNode` x23, `NavigationMeshBase`, `ReachSpec`, nextNavigationPoint chain, Level nav heads | regenerate chain; navmesh bake is [?] (3.3) |
| **Pure content (replace)** | StaticMeshActor/StaticMeshCollectionActor (all art), StaticLightCollectionActor, `Emitter` x39, `AmbientSound` x23, `LensFlareSource`, `HeightFog`, `SkeletalMeshActor` x17 (some are Kismet-controlled doors/chest spawn points, refs in `RightDoorList` etc.), `CameraActor` (intro cinematics), `Note` labels | replace with generated placements |
| **Baked** | LightMapTexture2D, ModelComponent, Texture streaming map, PhysX caches, precomputed visibility, per-map art packages | drop / empty (2.2) |

Refs that tie skeleton to content (the "3 patch points"): (a) `SeqVar_Object` values (`CrystalCoreActor`, `GlobalTreasureChestArchetype`...) and every `SeqVar_ObjectList.ObjList` (doors, chest locations, **spawn Notes**), (b) `SeqAct_ActorFactoryEx.Factory`, `SeqAct_MultiLevelStreaming.Levels` (level-streaming names: TreeofLife's streams one sublevel via `SeqAct_MultiLevelStreaming`; Entryway has none), (c) WorldInfo.MyMapInfo, Level.Actors/Nav heads/Model/GameSequences. Object refs are plain i32 export indexes, so after re-layout all must be remapped (`TheWorld.PersistentLevel...` paths make this mechanical; the props are tagged so refs are discoverable, except inside native tails: Level (2.2), collection actors (3.4), Model/StaticMesh bulk data).

## 9. Level streaming
`SeqAct_MultiLevelStreaming` in TreeofLife (`Levels` = array of {LevelName FName, ...}: one entry) streams a sub-level on `SeqEvent_LevelLoaded`; the stock campaign maps do **not** use streaming for geometry (one persistent Level, ~4,400-6,000 actors). `World` has no `StreamingLevels` in these cooked files. A generated map can ignore streaming. [V that no streaming sublevels exist in the persistent worlds examined; I for the rest]

## 10. Recipes
**R0 (smallest loadable map, no waves)**: take DunDefEntry's 14 exports, rename the Package/World/Level URL, drop its menu Kismet (LoadLevel/Gate/LevelLoaded) or keep it empty, set `DunDefMapInfo.IsGameplayLevel=true` + `GameInfoClasses`, add PlayerStart(s) (+ nav heads), add StaticMeshActors that import `Engine.EngineMeshes.Cube`.
**R1 (wave map)**: clone the whole *logic skeleton* of DD_Entryway_03 (Main_Sequence tree + gameplay actors + WorldInfo/MapInfo, with their import table entries), delete content actors and baked data, write Level with `[1,0]`, empty maps, versions `{0,0x02080390,0}`, nav heads, trailer `0 0`; generate StaticMeshActors/volumes/spawn Notes from the JSON layout; patch SeqVar refs; set tuning SeqVars (FinalWaveNumber ...) and EnemyWaveEntries templates.
Export count for R1 drops from 3,673 (2,617 are level objects incl. about 1,180 Kismet objects, 1,056 are embedded content copies) to roughly 1,500-1,800: all Kismet + gameplay actors/components + the generated placements; no embedded art.

## 11. Open questions / not verified [?]
1. Whether the engine accepts a Level without `NavigationMeshBase`/Pylon (ground AI), without precomputed visibility, with empty `TextureToInstancesMap` (expected yes: DunDefEntry/EmptyRoom do).
2. Exact framing of the CachedPhys SMData/PerTri stores (blob lengths `x/ne/len`, the stray "16"): not needed when we write empty stores; needed only if we want to *keep* donor collision.
3. Meaning of the World's 4 bounds records and of the Level trailer flag beyond "0 = none".
4. Whether `WorldInfo.TimeSeconds` etc. matter (no), whether bPathsRebuilt=false forces a rebuild at load (maybe slow/crash: set true).
5. PlayerStart enable state: unlisted stock levels have `bEnabled=false` (maps.lua fix_spawn); in wave maps `Prefab_PerLevelStartup` enables them [I].
6. Mission integration: `GameInfoClassOverride`, `KismetSwitch` values for a new map via `missions.js`.
7. StaticMesh / Material / Texture2D native layouts (needed to copy art) - not covered here.

## 12. In-game test plan (queued; the game was NOT started for this work)
Always work on copies; new file goes to `UDKGame\CookedPCConsole\FG_<name>.upk` (revert = delete it). Load with console/Lua: `map FG_<name>` (maps.lua `LoadLevel("FG_<name>.udk")`), read `Logs\` for the first error.
| Test | Content | Pass = |
|---|---|---|
| T0 | `DunDefEntry.upk` byte-for-byte copy renamed `FG_t0.upk` (+ only the Package export name changed) | loads, shows the menu-like empty level; proves "any new .upk in CookedPCConsole loads as .udk" and that rename is enough |
| T1 | T0 rebuilt by *our writer* (re-layout, uncompressed, same objects) | identical behaviour; proves the writer/offset code |
| T2 | R0: DunDefEntry skeleton + `IsGameplayLevel=true`, `GameInfoClasses=[UDKGame.Main]`, 1 PlayerStart, floor = 1 Cube StaticMeshActor scaled 40x40x1 | hero spawns and stands on the cube, no crash, ESC to menu works |
| T3 | T2 + DunDefCrystalCore + Forge + TowerAllowanceVolume | build phase UI works, towers can be placed |
| T4 | R1 with Entryway skeleton, content stripped, flat greybox arena, empty physics/visibility, Pylon + NavMeshBounds + FlightPathNodes | wave 1 spawns at the Notes, goblins path to the crystal (the navmesh risk), wave counter and `FinalWaveNumber` victory |
| T5 | T4 with tuned EnemyWaveEntries, different crystal position, 3 spawn areas | custom layout plays through to victory |
Failure triage: wrong ref -> crash on load with the object path in the log; bad Level tail -> access violation at "Serialize Level"; bad name index -> `FName` assert. Mirror of the earlier hero-import crash (guessed layout -> AV): bisect by keeping the donor Level bytes and swapping one block at a time.

## 13. Tool index (`research/newmaps/tools/`, Node, no deps; paths via `D:\ddmaps` scratch or straight from the game folder; read-only on the game)
`outline.js` (header + Level field map + WorldInfo + actor table + package split; `--classes --imports --actors --kismet --all`), `levelfull.js`/`level.js` (Level parser),
`header.js` (raw header + chunk table), `exporttable.js` (raw name/import/export/depends entries), `exports.js` (filtered export list), `props-cli.js`+`props.js` (tagged property dump),
`hex.js` (export hexdump), `kismet.js` (Kismet tree, links, properties), `pkgindex.js` (which file defines which top-level package), `startupcat.js` (class counts per package),
`pkgsplit.js`, `findseq.js` (wave-prefab detector over maps), `unpack.js` (write an uncompressed scratch copy; refuses to write inside the game folder), `lib.js` (shared loader; `parseAny` handles the 4/8/30-byte export heads).
Generated data: `data/outline-*.txt`, `data/kismet-tree-DD_Entryway_03.txt`.
