# Research 3: lighting, collision, cook requirements, loading (new generated maps)

Scope: what a cooked Dungeon Defenders map package must contain, how the game finds and lists maps, and what we can leave out
(baked lighting, visibility) or must reproduce (collision, navigation, package bookkeeping). Everything marked **[E]** was measured
on the real files in `UDKGame\CookedPCConsole` with `server\upk.js` (read only, in memory; scratch output in `D:\ddmaps\r3\`).
**[I]** is inference from those measurements. **[U]** is not verified in the game; section 9 is the test plan for those.
The game was not launched and no game file was modified.

Companion data: `kit.json` (asset kit), `scripts\` (every script used here, run with `node scripts\<name>.js <package> ...`).

## 0. Decisions in one screen

1. **Map file**: write `CookedPCConsole\<Name>.upk`, uncompressed (compression flag cleared, chunk table empty), all little endian.
   The game already loads an uncompressed, rewritten package: the patched `Startup_INT.upk` (written exactly this way by `server.js`
   `buildPackage` + `upk.decompress`) is verified in the real game. **[E]** (MODDING.md / PROJECT_STATUS) Not yet verified for a *map* file. **[U]**
2. **No baked data is mandatory.** No precomputed visibility exists in any of the 169 stock map packages scanned (zero `PrecomputedVisibilityVolume` actors) **[E]**; per-mesh lightmaps are optional
   (56 of 334 mesh components in DD_Lev_02 have none, 309 of 336 in AquaGauntletAssault_EG) **[E]**. A map without lightmaps is
   valid data; whether it *looks* right depends on lights and flags (section 5), which is the one big **[U]**.
3. **Build every generated map from a donor stock wave map** (copy of its package, new name, new GUID), not from scratch:
   the donor already holds the Kismet, GameInfo wiring, spawners, crystal, forge, NavMesh and the forced-export copies of all
   the content it uses. Then replace the level geometry (section 7).
4. **Collision**: use `DunDefMisc.CollisionCube` (always resident in `Startup_INT`) scaled non-uniformly and hidden, exactly as 100 stock maps do
   (3255 uses, 774 hidden) **[E]**. It needs no cooked PhysX data (the game cooks the scaled hull at run time) **[E: its RB_BodySetup has none and
   stock instances use arbitrary scales]**. Do not try to author BlockingVolume / Brush collision (contains cooked PhysX `NXS CVXM` blobs, section 6).
5. **Only import or copy assets the stock maps already use** (shaders for every stock material are in `RefShaderCache-PC-D3D-SM3.upk`, 121 MB). New
   materials are out of scope (no shader compiler path verified).
6. **Do not edit objects inside a forced-export package that keeps its stock name** (section 3.4): the loader reuses the object already in memory by name.
   Put anything new or changed in a package with a new name and GUID.

## 1. How the game finds and lists maps

* **Listing = mission entries.** `DunDefPlayers.heroManager.CampaignLevelEntries` (property array in `Startup_<LANG>.upk`; the ini lines are inert,
  MODDING.md) has 142 entries in Startup_INT **[E]** (`scripts\entries.js`). Each has `EntryIdentifierTag` (3-8 chars), `LevelFileName` (always `Name.udk`),
  optional `GameInfoClassOverride`, `KismetSwitch`, wave overrides. 110 distinct level files, **every one exists as `<Name>.upk` in `CookedPCConsole`**
  (no entry points at a missing file) **[E]**. `server\missions.js` already clones entries and validates that the file exists as a `.upk` beside Startup.
* **`.udk` is a name, not a file.** `UDKEngine.ini [Core.System]`: `MapExt=udk`, `Extensions=udk` for content paths, `SeekFreePCPaths=..\..\UDKGame\CookedPC`;
  yet the files are `*.upk` under `CookedPCConsole` (the exe contains the strings `\CookedPCConsole`, `SEEKFREELOADINGPCCONSOLE`, `GuidCache`, `CookedMods`). `LoadLevel("DD_Lev_02.udk")` finds `DD_Lev_02.upk`;
  unlisted maps such as `CrystalArea1`, `EmeraldCity`, `Frostdale` load the same way through `map <file>` (maps.lua: `file = target:gsub("%.udk$","") .. ".udk"`,
  then `GameReplicationInfo.LoadLevel(file, true, true)`) **[E]**.
* **Game mode is not derived from the file name.** The `MapPrefixes=(MapPrefix="DD"...)` lines are commented out in both `DefaultDunDef.ini` and `UDKDundef.ini`;
  `DefaultServerGame=UDKGame.main`. `EmeraldCity` (no `DD_` prefix) is a normal wave level **[E]**; `Frostdale` has `WorldInfo.GameTypesSupportedOnThisMap=[null]`
  and a `DunDefMapInfo_Delivery` map info and crashes without an override (MODDING.md). For a generated wave map keep the donor's `WorldInfo.MyMapInfo` (class `DunDefMapInfo`)
  and leave `GameInfoClassOverride` blank. Name the file `DD_<Name>` anyway (stock convention; costs nothing).
* **Discovery of a NEW file is assumed, not proven [U].** The package file cache is built from the cooked folder; no stock file added after install exists to prove it.
  Fallbacks, in order: (a) new file in `CookedPCConsole` (test T1); (b) `UDKGame\CookedMods\` (empty folder that `[Core.System] CachePath=..\..\UDKGame\CookedMods`, `CacheExt=.upk`
  points to; the exe has a workshop path `CookedMods\%s-%llu_Published.upk` and a native `DunDefHeroManager.GetModMapNames`; mission entries have `IsModMap` / `IsSubscribedModMap`
  fields, all false in stock) **[E strings, U behaviour]**; (c) overwrite a stock map file nothing lists (e.g. `Lunar_PVP_V2.upk`, `TestMap_*`) with a backup, which cannot fail discovery.
* **Menu entry** for a generated map = a custom `CampaignLevelEntries` clone (missions tab): `LevelFileName="DD_Name.udk"`, copy a campaign entry that has no
  `GameInfoClassOverride` (CAMPAL, CAMPCA ...). `maps.lua` `map <TAG>` then goes through `GRI.LoadMission(entry)`; `map DD_Name` goes through `LoadLevel`.
* **GuidCache.upk** (54 KB, `Engine.GuidCache`, layout `NetIndex(-1) None count(1023) { FName(8) FGuid(16) }`) **[E]** maps 1023 package names to GUIDs:
  all stock maps plus every forced-export sub-package (e.g. `DD_Lev_02_Geo`). 176 of 188 files that it names match their header GUID; 12 do not
  (`CrystalArea1..6`, the four `*_EG` gauntlet files, `GuidCache`, `LocalShaderCache`) and `CrystalArea1` still loads and plays (MODDING.md) **[E]**,
  so a GUID mismatch with the cache does not block loading in a normal single/host session. It is for net package checks: clients that join must hold a
  byte-identical copy (same GUID) **[I]**. Three files are not in the cache at all (`ANTLEE_TOE_1.3.1`, `GlobalPersistentCookerData`, `RefShaderCache-PC-D3D-SM2`).

## 2. Package container rules (measured on all 182 packages, `scripts\hdr.js`, `survey.js`)

| Field | Value in every stock map | Rule for a generated map |
|---|---|---|
| Tag | `0x9E2A83C1`, little endian (bytes `C1 83 2A 9E`) | same |
| Version / licensee | 679 / 2 (engine 6262, cooker 105; 17 packages are 678 / 2: CrystalArea1-6, DD_ForgeRoom, DD_TownInTheCliffs, Frostdale, Lunar_PVP_V2, Event_Shipyard_spooky, Pirate_Base_TestChallenge, Ramparts_Halloween, Spires_Halloween, TurkeyAlly and two online subsystems, so the loader takes both) | 679 / 2, engine 6262, cooker 105 |
| FolderName | `"None"` (FString len 5) | same |
| PackageFlags | stored `0x228A0009` (155 of 171 maps), i.e. `0x208A0009` + StoreCompressed `0x02000000`; EmptyRoom `0x028A0009` | copy the donor's, **clear `0x02000000`** (what `upk.decompress` does). Bits: `0x1` AllowDownload, `0x8` Cooked, `0x20000` Map, `0x80000`, `0x800000`, `0x20000000` (names per UE3 `EPackageFlags`, not independently confirmed) |
| Counts and offsets | names at 125 (compressed form has `CompressionFlags`+`ChunkCount` = 8 bytes at 117..124; names always start at 125) | uncompressed form: `CompressionFlags=0`, `ChunkCount=0`, tables follow at 125 |
| Table order | Names, Imports, Exports, Depends, then export data starting exactly at `TotalHeaderSize` **[E]** | same; `ImportExportGuidsOffset == TotalHeaderSize`, both guid counts 0, `ThumbnailTableOffset 0` |
| Depends table | `ExportCount * 4` bytes, all zero | write zeros |
| Generations | exactly 1: `{ExportCount, NameCount, NetObjectCount}` | `ExportCount`, `NameCount`, and `NetObjectCount = max(export NetIndex)+2` (EmptyRoom 38 = 36+2, DD_Lev_02 4828 = 4826+2) **[E]** |
| Package GUID | 16 bytes in header = `Guid` of the top-level `Package` export named like the file (DD_Lev_02 `e9c377ad...`) | new random GUID in BOTH places; rename that export (`DD_Lev_02` -> new stem) **[E]** |
| Name entry | FString + 8-byte flags, always `0x0007001000000000` (one entry `0x0007011000000000`) | same flags for new names |
| Export entry | class, super, outer, name(8), archetype, ObjectFlags(u64), size, offset, ExportFlags, NetObjects[], package GUID(16), package flags(4) | see 3.3 |
| Compression | LZO1X chunks (`CompressionFlags=2`), chunk ~1 MB | **not needed**: `server\lzo.js` only decompresses; uncompressed is accepted by the loader (Startup_INT). Size cost x1.4 (DD_Lev_02: 34 MB -> 48 MB) |
| Size | stock maps 5 MB (DD_BurningArena) .. 160 MB compressed (lobbies), the decompressed donor is ~1.4x | keep a new map under ~60 MB uncompressed: the 32-bit game (`Binaries\Win32`) has a 2 GB address space [I] |
| Endianness | little endian everywhere (PC) | same |

Export `head`: the first int32 of an export's data is its **NetIndex** (`-1` for non-net objects, 154 of DD_Lev_02) **[E]**; actors have a state-frame
header instead (property list starts at byte 30 for `StaticMeshActor`; `upk.parseExport` fails on them, `scripts\pk.js parseAny` brute-forces the start). Object flags seen:
actors/components `0x0007000100000000` (Transactional + LoadForClient/Server/Edit), shared meshes `0x000F000400000000` (+Public, +Standalone) with `ExportFlags=1` (ForcedExport),
name-table-level `Package` forced exports `0x0007000400000000`.

### 2.1 Bulk data carries absolute file offsets (the one trap when relocating)

`FByteBulkData` headers (texture mips, LightMapTexture2D, mesh raw data ...) are `flags, ElementCount, SizeOnDisk, OffsetInFile` followed by the payload when stored
inline. Measured on `EmptyRoom` `NormalizedAverageColor0_1`: `OffsetInFile = 52141` and the payload really is at file offset 52141 of the **decompressed** layout **[E]**.
So anything that moves an export, grows the header (new names/imports/exports) or concatenates packages must add the delta to every bulk-data offset in the affected
exports. Because stock packages carry `0x80000` (lazy loading disallowed, payload read inline) the loader may ignore the field **[I]**, but do not rely on it.
Two safe strategies: (A) rebuild the header and rebase every bulk data offset (needs per-class parsers for Texture2D, LightMapTexture2D, StaticMesh, SkeletalMesh,
SoundNodeWave ...); (B) never grow or move what exists: keep the header size and append new/changed exports **after** the last export (what `buildPackage` does),
and relocate only the *tables* (names/imports/exports/depends) to the end of the file with updated header offsets if they must grow **[U: table-at-end untested]**.
Strategy B needs no bulk-data work and is the recommended first implementation; it needs T2.

## 3. Imports, exports, resident content

### 3.1 What is always loaded (so an import entry is enough)
* `Core.upk`, `Engine.upk` (`EngineMeshes.Cube/Sphere`, `EngineMaterials.*`, all engine classes, `Default__PointLightMovable` ...), `UDKGame.upk` (game classes), `GameFramework.upk`.
* **`Startup_INT.upk`** (242 MB, 164,341 exports, 427 top-level forced-export packages such as `DunDefArchetypes`, `DunDefKismetPrefabs`, `DunDefMisc`, `Base_Materials`,
  `DunDefTowers`): stock maps import 913 Engine, 3009 UDKGame, 106 Core objects and 370 `DunDefKismetPrefabs` objects from these **[E]**. Everything the
  gameplay logic needs (archetypes, prefabs, enemies, HUD) is resolved this way, never duplicated in the map.
* Import entry format `{ClassPackage(8), ClassName(8), Outer(4), ObjectName(8)}`; a package root is an import of class `Package`, `ClassPackage Core`, outer 0
  (EmptyRoom: `-19 Core.Package Core`, `-20 Engine`, `-21 EngineMaterials`, then `-18 Engine.Material EngineMaterials.DefaultMaterial` with outer `-21`).

### 3.2 What each stock map duplicates
Environment meshes/materials/textures live in forced-export sub-packages **inside every map that uses them** (`DD_Lev_02_Geo`, `Forest_Geo`, `TalayMines_Geo`...
GUID per package, identical across maps; `GuidCache` lists all 1023). DD_Lev_02 has 201 `StaticMesh` exports, 91 `Material`, 179 `Texture2D`; DD_BurningArena (a 5 MB map) 9 meshes, 3 imported.
A meshes' `BodySetup` is a **tagged property** pointing at an `RB_BodySetup` sub-object **[E]**. Env meshes from other maps cannot be imported as `DD_Lev_02_Geo.X`
(seek-free: the object must already be in memory, and a forced-export package is not a file) **[I]**; they must be *in* the package. Hence the donor strategy.

### 3.3 Export bookkeeping for objects the generator adds
Clone a similar donor export and keep: class, super, archetype, `ObjectFlags`, `ExportFlags`, `PackageGuid=0`, `PackageFlags=0`. Set a unique `NetIndex` (-1 is valid) and unique
`(outer, name)`. Names with a numeric suffix (`StaticMeshActor_5000`) are `{baseNameIndex, number+1}` (`Package.nameBytes`). Each new Actor must be added to the
Level's actor array and to `StaticMeshCollectionActor.StaticMeshComponents` where relevant (research 1/2 cover the Level layout).

### 3.4 Forced-export name collision rule [I]
The loader resolves a forced export by name; if an object of that name is already in memory (the lobby or the donor shares `DunDefEnvironment6`, `DunDefProps`...), it keeps
the in-memory object. So a generated map that edits `DD_Lev_02_Geo.Sandpit` in place **while keeping the name and GUID** would silently show the stock mesh. Anything changed or new must go
in a new top-level package (new name, new GUID, flags `0x20000001`, a `Package` export with `ExportFlags=1`) and be registered nowhere else (no GuidCache entry needed for standalone).

## 4. What baked data a level carries (and what the generator must do about it)

Counts are over all 169 stock map packages (`classcount.js`) unless stated.

| Data | Where in the file | Needed? | Evidence | Generator action |
|---|---|---|---|---|
| **Lightmaps (2D)** | `LightMapTexture2D` exports, two per lightmap group: `DirectionalMaxComponent0_N` + `NormalizedAverageColor0_N`, PF_DXT1, inline bulk (EmptyRoom 1024x64 = 44 KB; DD_Lev_02 175 KB each; BurningArena 700 KB); `WorldInfo.PackedLightAndShadowMapTextureSize` 512 (DD_Lev_02) / 1024 (default) | optional | 56/334 DD_Lev_02 mesh components have none | see 5 |
| Per-component lightmap link | native tail of `StaticMeshComponent` = `LODData`: `int32 LODCount; per LOD { int32 nShadowMaps(0); int32 nShadowVertexBuffers(0); int32 LightMapType(2 = 2D); int32 nLightGuids; Guid[n]; {LightMapTexture2D ref, float3 scale} x2; int32 0; float3; float2 CoordScale; float2 CoordBias; uint8 bAllowDirectional }` | optional | decoded on DD_Lev_02 `StaticMeshActor_1163.StaticMeshComponent_185` (tail 1093 = 4+4+4+4+4+63*16+65) | `tail = 00 00 00 00` (LODCount 0) is the valid "no lightmap" form (stock tail of 56 comps) |
| Light GUID list | inside that tail (63 GUIDs in the sample) | with lightmap | lights in `StaticLightCollectionActor` carry `LightGuid`/`LightmapGuid` | copying a donor tail unchanged is consistent; never edit alone |
| ShadowMapTexture2D | dominant-light shadow maps: 635 in 91 maps; `DominantDirectionalLightComponent` is 42 KB (DD_Forest_Assault) | optional | 60 maps use a DominantDirectionalLight | drop the dominant light or keep the donor's untouched |
| BSP `Model` + `ModelComponent` lightmaps | 20 `Model`, 103 `ModelComponent` in BurningArena (Level 301 KB); DD_Lev_02 has 0 ModelComponents | the level needs one (possibly empty) `Model`/`Polys` | EmptyRoom: 8 ModelComponents + 2 lightmaps = a box room; every map has `Model_0` | keep the donor's |
| **Precomputed visibility** | would be `PrecomputedVisibilityVolume` + data in `Level` | **no** | zero maps have a `PrecomputedVisibilityVolume` | nothing |
| Precomputed light volume (indirect light for moving objects) | inside `Level` native data, not decoded | unknown | DynamicLightEnvironment is on 954 Startup objects and 408 in one gauntlet map | keep the donor's Level data; watch hero brightness in T5 |
| `LightmassImportanceVolume`, `bMapNeedsLightingFullyRebuilt` | actor / WorldInfo flag; EmeraldCity's streamed geometry sublevel ships with the flag `true` and lightmaps | harmless | exists in all 169 maps | keep |
| PhysX cooked data | `BodySetup.PreCachedPhys*`, `BrushComponent` tail `NXS CVXM` | no for meshes | see 6 | reuse stock meshes |
| **NavMesh** | `Pylon` + two `NavigationMeshBase` exports (43 + 37 KB BurningArena, 158 + 105 KB DD_Lev_02) + `NavMeshBoundsVolume`; plus 90 `ReachSpec` + 18 `FlightPathNode` | **yes for AI** (160 maps have a Pylon) | cooked navigation polygons | cannot be regenerated; either keep the donor's footprint (layout stays compatible with it) or research 4 must decode `NavigationMeshBase` |

Not needed and absent from every map: precomputed visibility, `PostProcessVolume` on most (14 maps), terrain on a minority (68 maps; `EmeraldCity_Small` has 35 `TerrainComponent`).

## 5. Lighting without baked data (the open question)

### 5.1 What the data proves
Property defaults read from `Engine.upk` (`scripts\defs.js`):

* `StaticMeshActor.StaticMeshComponent0`: `bForceDirectLightMap=true`, `bAcceptsDynamicLights=false`, `bUsePrecomputedShadows=true`.
  `PrimitiveComponent`: `bAcceptsDynamicLights=true`, `MeshComponent`: `bAcceptsLights=true`, `CastShadow=true`.
* `LightComponent` defaults: `bPrecomputedLightingIsValid=true`, `CastShadows/CastStaticShadows/CastDynamicShadows=true`.
  `PointLight` / `SpotLight`: `LightAffectsClassification=LAC_STATIC_AFFECTING`, `UseDirectLightMap=true` (baked only).
  `DirectionalLightToggleable`: `LAC_DYNAMIC_AND_STATIC_AFFECTING`, `UseDirectLightMap=false`, `bStatic=false`.
  `PointLightToggleable`: `UseDirectLightMap=false`, `bStatic=false`. `PointLightMovable`: `CastDynamicShadows`, `LAC_DYNAMIC_AND_STATIC_AFFECTING`, `bMovable`. All three classes live in Engine.upk (always loaded).
  `DominantDirectionalLight` / `DominantPointLight`: `LAC_DYNAMIC_AND_STATIC_AFFECTING`.
* Stock maps already contain fully dynamic lights: `PointLightToggleable` (39 maps, 636 actors), `PointLightMovable` (6 maps, 84), `DirectionalLightToggleable` (2).
  DD_Forest_Assault has a `DirectionalLightMovable` actor whose component is the recipe for "a purely dynamic sun":
  `bForceDynamicLight=true, bForceDrawDynamicLight=true, CastShadows=false, CastStaticShadows=false, CastDynamicShadows=false, bCastCompositeShadow=false,
  bPrecomputedLightingIsValid=false, LightAffectsClassification=LAC_USER_SELECTED`, with its own `LightingChannels` (class `DunDefCrystalQuest.DirectionalLightMovable` is a Class
  export inside that map package; the engine class `DirectionalLightToggleable` is the equivalent resident choice).
* Designers use "dynamic light acceptors": WorldInfo `VisibleGroups` of DD_Lev_02 lists `dynamiclight_acceptors`, `corelight_acceptors`, `decal_acceptors`; 57 of its mesh components have
  **both** a lightmap and `bAcceptsDynamicLights=true` **[E]** (baked base + additive dynamic lights). 14 + 4 components (doors, wheels, `InterpActor`s) have no lightmap and either a
  `DynamicLightEnvironmentComponent` (the standard UE3 way for moving objects) or nothing.
* **There is no stock example of a whole level lit only dynamically.** [E negative]: only one stock map (AquaGauntletAssault_EG, a tower/enemy gameplay file, 336 components) has zero
  lightmap textures, and its geometry is tower archetypes with `DynamicLightEnvironment`.

### 5.2 Options (ordered by confidence)
| ID | Recipe | Confidence |
|---|---|---|
| **L0** keep baked | Keep donor `LightMapTexture2D` exports and each placed mesh's `LODData` tail. New instances of an existing mesh copy the tail of any donor instance of the same mesh (same lightmap tile: wrong GI/shadows, no crash, identical UV set). Instances of meshes the donor never lit have no tail to copy: use L2 for them | highest: all data is stock-valid |
| **L1** strip lightmaps, keep lights | tail -> `00 00 00 00`; the stock static lights are `LAC_STATIC_AFFECTING` and `bPrecomputedLightingIsValid=true` by default, so UE3 treats them as baked and applies nothing dynamically -> expect black meshes [I] | low (probably dark) |
| **L2** dynamic lighting | L1 + per component `bAcceptsDynamicLights=true`, `bUsePrecomputedShadows=false`, `bForceDirectLightMap=false` (property overrides on the SMC) + `bAcceptsLights=true` + 1 `DirectionalLightToggleable` (sun) with matching `LightingChannels` + a `SkyLight` or a few `PointLightMovable` for ambient; or set `bPrecomputedLightingIsValid=false` on the stock lights so they are drawn dynamically | medium, **[U]** |
| **L3** fullbright | per component `Materials=[...]` override with an opaque `MLM_Unlit` material. 69 opaque + 28 masked unlit materials exist, only `Base_Materials.StaticMeshes.Unlit.SM_Opaque_Unlit` (Startup_INT, 22 MICs) is resident; `DD_Lev_05_Geo.black_mat` is in 52 maps | medium: visually flat but cannot go black; needs textured stock unlit MICs (kit.json `residentUnlitMaterials`) |
| **L4** heroes only | the characters use `DynamicLightEnvironmentComponent` (`bSynthesizeDirectionalLight`, `AmbientGlow` default black): with no precomputed light volume and no dynamic light they may be dark | test with L2's sun |

Recommendation: ship **L0** for the first generated maps (donor lightmaps, geometry reuses stock pieces in stock-like arrangements), make **L2** the fallback for pieces without lightmap data, and keep
**L3** as the "always visible" debug mode. Pick by test T5.

## 6. Collision (what stock maps actually do)

* **Floors/terrain-like meshes are NOT collision.** `DD_Lev_02_Geo.Sandpit`: `CollideActors=false, BlockRigidBody=false, RBChannel=RBCC_Nothing, bDisableAllRigidBody=true`
  and no `BodySetup`; collision is provided by 107 `BlockingVolume`s in that map (94 of 169 stock maps have 100 or more BlockingVolumes, 166 have at least one, 20,416 in total) **[E]**.
* A `BlockingVolume`'s `BrushComponent` carries `BrushAggGeom` (KAggregateGeom, 2143 bytes in the sample) and a 4046-byte tail starting `NXS\x01CVXM`: **PhysX-cooked convex data** **[E]**. We cannot author that.
* `Default__StaticMeshComponent` is collidable (`CollideActors, BlockActors, BlockZeroExtent, BlockNonZeroExtent, BlockRigidBody = true`) **[E]**, so a placed mesh with a `BodySetup` blocks unless a component
  override turns it off; DD_BurningArena's 1089 components are 1018 collidable **[E]**.
* **Mesh collision = tagged `BodySetup` property -> `RB_BodySetup` { `PreCachedPhysDataVersion = 34079632` (0x2080010, PhysX SDK version), `AggGeom` }.**
  `AggGeom` is a tagged struct with `ConvexElems`/`BoxElems`/`SphereElems`/`SphylElems`; a `KConvexElem` holds `VertexData, PermutedVertexData, FaceTriData, EdgeDirections,
  FaceNormalDirections, FacePlaneData, ElemBox` (Cube: 1 convex, 741 bytes). Only meshes that were placed at several scales have `PreCachedPhysScale` and a cooked blob in the
  tail (Sphere: 5 scales, tail 124 KB); the Cube/CollisionCube have none and still work at any scale in 100 stock maps, so the game cooks at run time (`NxCooking.dll` is
  shipped in `Binaries\Win32`) **[E, run-time cooking inferred]**.
* **Recipe (copy of the stock pattern):** `StaticMeshActor` (or a `StaticMeshCollectionActor` entry) + component `StaticMesh=DunDefMisc.CollisionCube`, `Scale3D=(sx,sy,sz)` where the cube is 256 uu
  wide (size/256), `HiddenGame=true`, `bAcceptsLights=false`, `bAcceptsDynamicDominantLightShadows=false`, `CachedMaxDrawDistance=15000`, `tail=00000000`; placement matrix 64 bytes
  per component. In a `StaticMeshCollectionActor` the placements are the **native tail: `ComponentCount x FMatrix(64 bytes)`, row major, translation in row 3** (e.g. LobbyLevel_Outdoors
  collection 386: 100 components, tail 6400 bytes) **[E]**.
* Zero-extent collision (traces) for any mesh uses its kDOP tree, always present in the `StaticMesh` native data **[I]**.

## 7. Geometry architecture recommended for the generator
1. **Donor** = a stock campaign wave map without `GameInfoClassOverride` that owns its kit. Candidates (kit.json `waveCapableDonorsBySize`): `DD_Lev_06_WIP_TEST` (17.7 MB, CAMPCA), `DD_TheSpires` (18.9), `DD_TheRamparts` (19.9),
   `DD_Lev_04` (22.3), `DD_Entryway_03` (22.7), `DD_RoyalGardens` (22.9), `ServantsQuarters` (23.3). Smaller but event-specific: `DD_BurningArena` 5.3 MB (`DunDefGiveaway.BurningArenaGameInfo` override), `Valentines_2012_Test` 11 MB, `RelayGameMode` 12 MB.
2. **Precedent for separating geometry from gameplay**: 37 maps use `LevelStreamingAlwaysLoaded` (65 actors); `EmeraldCity_Small` is a package with two levels: `TheWorld` (gameplay: Kismet, spawn, 1 `StreamingLevels` entry) and
   `EmeraldCity_EnvArt01_Small.TheWorld.PersistentLevel` (7.5 MB, 1855 `StaticMeshActor` and nothing else, own `WorldInfo`) **[E]**. A generated map can replace only that second `Level` export; gameplay objects stay.
3. Floors/walls/towers/props: kit.json. The families with the most collision-bearing meshes: `Arabia_Geo` (202 meshes, 107 with shapes), `Crystal_Geo`, `TalayMines_Geo`, `SkyCity_Geo`, `Mayan_Geo*`, `Forest_Geo`, `TavernExpansion`,
   `DunDefEgypt`, `ShipRuins_Geo`. Half-extents in kit.json; the stock modular tile `DunDefEnvironment6.Mesh.LargeTilePiece` is 252x252x32 uu with convex collision, `Jordans_Ramparts_Assets.Mesh.GreyStoneStairsx8` 256x512x128, `Jordans_Forest_Assets.Mesh.StoneWallsLong`
   74x512x164, crates/barrels ~128 uu. Mesh categories there are heuristic.
4. Material safety: use materials already attached to the chosen mesh (kit.json `pieces[].materials`); a mesh's own `Materials` override array is what stock maps use for variants (36 of 334 components in DD_Lev_02).

## 8. Package build checklist for the prototype (`server\mapgen`)
1. `decompress` donor, parse with `Package` + `scripts\pk.js` (extended export fields: super, objectFlags, exportFlags, net array, package guid/flags).
2. Rename package (name table entry `Donor` -> `DD_Name`, the `Package` export), new GUID in header + export, clear `0x02000000`, compression fields 0.
3. Strategy B writer: keep every existing byte and offset; append new export data after the old end; write new export table entries with `SerialOffset` pointing at the appended data; if tables must grow, move them to the file end and set `NameOffset/ImportOffset/ExportOffset/DependsOffset`, keep `TotalHeaderSize`/first-export offset valid **[U]**. Update generation counts.
4. Offline self-check (extend tests): re-parse with `upk.js`, every export `[offset, offset+size)` inside the file and non-overlapping, every object reference index valid, every name index valid, every import chain closed (outer exists), bulk-data offsets of untouched textures unchanged, NetObjectCount = max NetIndex + 2.
5. Do not touch `GuidCache.upk`, shader caches or `Startup_*.upk` for standalone use.

## 9. Test plan (queued for the game worker; use the existing `maps.lua` commands; 32-bit first, then 64-bit)

Setup per test: build with mapgen into a scratch folder, back up nothing needed (new file), copy to `UDKGame\CookedPCConsole\DD_ForgeT<n>.upk`, start the game with the loader, open the console. Remove the file after the series.
Check the game log (`Logs\`) for `Warning`/`Error` lines mentioning the package name (missing import, `Failed to load`, GUID or bulk-data complaints).

| Test | Build | Command | Pass criteria |
|---|---|---|---|
| T0 offline | any | `node tests\...` (mapgen) | structure checks in section 8.4 pass; donor round trip rebuild is byte-identical except the renamed package + GUID |
| **T1 identity clone** | `DD_Lev_06_WIP_TEST` renamed `DD_ForgeT1`, uncompressed, nothing else changed | `map DD_ForgeT1 easy waves=2`; baseline `map CAMPCA easy waves=2` | file is discovered; `loading file DD_ForgeT1.udk`; level appears; a hero spawns; skip build phase (`forge.call(pc,"ServerWantToSkipBuildPhase",true)`) and wave 1 spawns enemies; no log errors. Fails -> try CookedMods, then overwrite fallback (section 1) |
| **T2 header growth** | T1 + 3 new names, 2 new imports, 5 new exports (strategy B) | `map DD_ForgeT2 easy waves=2` | identical to T1; new actors exist (`forge.all("StaticMeshActor")` count +5) |
| T2b | same via strategy A (rebased bulk offsets) | same | identical; use to decide which strategy ships |
| **T3 geometry move** | donor with 20 `CollisionCube` blocks added as hidden walls + 10 donor-kit meshes moved by +2000 uu in x | `map DD_ForgeT3 ...` | meshes appear at the new place; walking into a hidden block is blocked; a new floor from kit.json with convex shape supports the hero; jump onto/over a block |
| **T4 collision matrix** | one test room: hidden CollisionCube (scale 4,4,1) as floor with a stock floor mesh on top (CollideActors=false) | log hero Z each second (Lua: `forge.all("DunDefPlayer")[1]:get("Location")`) | Z stable = standing; also drop a ball (hero fire) and see enemies pathing: **NavMesh** footprint check (enemies reach the crystal) |
| **T5 lighting matrix** | same T3 geometry in 5 variants L0, L1, L2, L3, L2+sun (section 5.2) | screenshot (game-automation skill) at a fixed spot for each, plus hero visible in the frame | record per variant: geometry visible Y/N, black Y/N, hero brightness, frame time, any flicker or shader-compile hitch. Decides the default look |
| T6 mission entry | missions tab: custom entry cloned from CAMPCA with `LevelFileName="DD_ForgeT1.udk"` | `maps ForgeT`, then `map <TAG>` | entry listed and loads via `GRI.LoadMission`; final wave setting honoured |
| T7 reload | load T1, `ClientTravel("MenuLevel")`, load T1 again, then a stock map | `map ...` x3 | no leak/crash, memory stable (`Check Memory.bat`) |
| T8 64-bit | repeat T1, T3 | `Play 64-bit with Mods.bat` | same result |
| T9 multiplayer note | host T1 and look at net package list | n/a (second client cannot run: MODDING/PROJECT_STATUS) | document only |

## 10. Risks / unknowns ranked
1. New map file discovery and acceptance of an uncompressed *map* package **[U]** (T1). Mitigations in section 1.
2. How unlit-by-bake meshes look (L1/L2) **[U]** (T5). Mitigation L0/L3.
3. Hero lighting without the donor's light volume **[U]**; keep the donor Level data.
4. Navigation: generated layouts must stay inside the donor NavMesh or the AI will not path (cooked `NavigationMeshBase` is not decoded) **[known gap]**.
5. Forced-export name reuse (section 3.4) **[I]**: always give changed content new package names.
6. Memory in the 32-bit process for 100+ MB donors **[I]**: choose small donors.
7. Runtime PhysX cooking for scaled collision cubes is relied upon **[E for stock use, mechanism inferred]**.

## 11. Reproduction (all read-only on the game)
`node scripts\hdr.js <file.upk>` header + chunk table; `scripts\dumpsmall.js EmptyRoom` full dump of the smallest map (24 exports); `hist.js`, `roots.js`, `actors.js`, `classcount.js`
class counts; `props.js <pkg> "<Class:path>" [n]` typed property dump; `classprops.js Engine <Class...>` engine property lists; `defs.js "<regex>"` Engine defaults; `smc.js`, `tail1.js`, `tail2.js`,
`dynacc.js`, `nolm.js` lightmap/LODData analysis; `guidcache.js` GuidCache decode and check; `survey.js` + `kit.js` + `buildkit.js` build `kit.json`; `matscan.js`, `cubeuse.js`, `unlit.js` materials and collision cube usage.
Raw outputs: `D:\ddmaps\r3\{survey,classcount,mats,cubeuse,kit_all,guidcache}.json`.
