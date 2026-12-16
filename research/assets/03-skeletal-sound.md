# Research assets 3: SkeletalMesh, animation, sound, and how custom assets reach gameplay

Date: 2026-12-15. Scope: feasibility with evidence, no game launch, no game file modified (everything read in memory from
`UDKGame\CookedPCConsole\Startup_INT.upk` with `server\upk.js` + `research\newmaps\scripts\pk.js`). Companion: `04-ingame-test-plan.md`.
Siblings (static mesh, texture, material, serializers) are written by other workers; this note only relies on what is measured here.

Tags: **[E]** measured on the real files (script named in the text, all in `research\assets\proto\`), **[I]** inference, **[U]** not verified (needs the game).

## 0. Answer in ten lines

1. **Sound is the easiest asset class.** Every one of the 1375 `SoundNodeWave` exports in `Startup_INT` has the *same* layout: tagged props + four bulk blocks, and the only
   payload is **standard Ogg Vorbis** (raw PCM stripped, no XMA/PS3 data) **[E]**. A `SoundCue` is just props (no editor data). Importing an `.ogg` is a few hundred lines. WAV needs a
   Vorbis encoder; none exists on this PC (no ffmpeg/oggenc/sox, Python has no audio modules) **[E]**, so Stage S1 takes `.ogg`, a later stage writes our own encoder.
2. **Weapons, accessories and pets are 1-bone SkeletalMeshes**: 324 of 742 skeletal meshes have exactly one bone, 726 of 742 have a single LOD **[E]**. A custom weapon from an OBJ is
   therefore "skeletal mesh with one bone, all vertices on bone 0", with no skeleton design and no animation. This is the best value skeletal target.
3. **Characters/enemies: reuse the stock skeleton.** The enemy archetype binds `SkeletalMesh + AnimTreeTemplate + PhysicsAsset + AnimSets` on one component **[E]**. A new mesh skinned
   to the *same bone names/order* keeps every stock animation, AnimTree and ragdoll. A brand new skeleton also needs its own AnimSet/AnimTree/PhysicsAsset and is the expensive path.
4. **Animation data is not exotic**: 3076 of 3078 `AnimSequence` use `ACF_Float96NoW` (plain floats, no key reduction) and one `CompressedTrackOffsets` table **[E]**. I fully resolved the
   track layout (section 3.3), so writing sequences from glTF animation is straightforward once a skeleton exists.
5. **Retexture-only is the cheap win**, and it needs no skeletal code: weapons/pets/enemies take their look from a `MaterialInstanceConstant` whose `Parent` is a stock material and whose
   `TextureParameterValues` name the textures **[E]** (`sword02_MIC` -> `weaponColorized_MAT`; enemies also have `DifficultyMaterials[]`). Only a **Texture2D + MIC** is new.
   Constraint **[E]**: only 249 of 755 stock Materials carry `bUsedWithSkeletalMesh`; a skeletal item must use one of those parents or it has no GPU-skin shaders.
6. **How assets reach the game is the real risk, not the formats.** Every stock map imports only from packages that live inside `Startup_INT` (forced exports); there is *no* precedent for a
   map importing a separate custom `.upk` **[E]** (section 5). Proven so far: a *map* file in `CookedPCConsole` with all its new objects inside it (05-ingame-results.md). So: embed assets in
   the map package (proven pattern), or replace-in-place inside `Startup_INT` (patcher exists), and treat "extra standalone package" as an experiment.
7. **The existing Startup patcher cannot add objects** (it rewrites export data and the export table entry only, `server.js buildPackage`) **[E]**. It also does not know about bulk-data
   offset fields; moving a sound/texture/mesh export to the end of the file needs those fixed (section 2.3).
8. Estimate (focused work, offline-testable parts): sound S1 2-3 days, 1-bone weapon from OBJ 4-6, retexture pipeline 2 (given Texture2D import), reskin of stock skeleton 6-8, animation import 4-5,
   new skeleton end to end 12+, own Vorbis encoder 4-6. Details in section 6.
9. Nothing in this note has been tried in the game. The first in-game gate is `04` tests A1 (map-embedded static mesh+texture) and A3 (in-place Startup replacement).
10. Crash hazards known from earlier work: `forge.find` of a non-existent path crashed the loader; a map file added while the game runs is not discovered (05-ingame-results.md).

## 1. What the game ships (counts from `Startup_INT`, 164,341 exports) **[E]** `proto\survey.js`

| Class | Count | Class | Count |
|---|---|---|---|
| SkeletalMesh | 742 | SoundNodeWave | 1375 |
| AnimSet | 282 | SoundCue | 975 |
| AnimSequence | 3078 | SoundNodeAttenuation / Random / Modulator / Mixer / Looping / Delay | 791 / 617 / 420 / 118 / 87 / 65 |
| AnimTree | 111 | StaticMesh / Texture2D | 757 / 4890 |
| PhysicsAsset | 79 | Material / MaterialInstanceConstant | 755 / 2501 |

Maps carry their own: `DD_Lev_02` has 77 waves, 75 cues, 4 skeletal meshes, 24 sequences, 2 AnimSets **[E]** (so a map package is a legitimate home for sound/skeletal content).
`Engine.upk` has one of each class as defaults only.

## 2. Sound

### 2.1 SoundNodeWave export layout **[E]** (`proto\snd.js`, `ogg.js`, `ogg2.js`, `ogg3.js`, `bulkoff.js`; all 1375 waves, 0 exceptions)

```
head   4 bytes                                  (object header, same as every export)
props  Duration(float) NumChannels(int) SampleRate(int) RawPCMDataSize(int)   -- 1371 waves
       (+ CompressionQuality int in 3, + bLoopingSound in 1)                    None terminator
tail   RawData   bulk  flags=0 count=0 size=0  offset   (16 bytes, empty: raw PCM was stripped)
       PC data   bulk  flags=0 count=N size=N  offset   (16 bytes) + N bytes of Ogg Vorbis
       X360 data bulk  all zero except offset           (16 bytes, empty)
       PS3 data  bulk  all zero except offset           (16 bytes, empty)
```

* A bulk header is `flags(u32) elementCount(i32) sizeOnDisk(i32) offsetInFile(i32)`. Flags are 0 in all 1375 PC blocks = stored inline, uncompressed.
* **`offsetInFile` is the absolute file offset of the payload start (right after the 16-byte header)**: it equals `tailAbs+16` for the empty RawData block and `tailAbs+32` for the PC block in
  all 1375 waves **[E]**. When an export is moved, these four fields must be rewritten (the engine probably reads inline blocks sequentially and ignores them **[U]**, but write them right).
* The tail length is exactly `16+16+N+16+16` for every wave **[E]**, so a serializer is a closed formula.
* Derived props are exact **[E]**: `RawPCMDataSize = lastPageGranule * NumChannels * 2` and `Duration = lastPageGranule / SampleRate` (within 0.002 s) hold for 1375/1375 waves.
  The importer therefore needs no decoder: read the Ogg pages, take the last granule position.
* Payload: standard Ogg Vorbis (`OggS`, one logical stream, serial 0, Vorbis identification header with channels/rate/nominal bitrate). Mono 1301, stereo 74; rates 44100 (1356), 48000 (14), 22050 (1),
  11025 (4) **[E]**. Nominal bitrate about 75 kbit/s at quality 50. The engine accepts several rates, so **no resampling is needed**; keep the user's rate.
  Property names (`Duration`, `NumChannels`, `SampleRate`, `RawPCMDataSize`, `CompressionQuality`, `bLoopingSound`) are already in the name table, no new names are needed.
* `Engine.upk` also defines `SoundNodeWaveStreaming`; no stock wave uses streaming/`.tfc` audio **[E]** (nothing but inline PC data).

### 2.2 SoundCue and nodes **[E]** (`proto\cue.js`)

A cue is `FirstNode(object) + Duration(float)` plus child exports (nodes). Example `Barbarian.SFX.Barbarian_DoubleSword`: `SoundNodeAttenuation(RadiusMax=3000, ChildNodes=[Mixer])`,
`Mixer(InputVolume[2], ChildNodes[2])`, `Random(Weights[3], ChildNodes[3])`, the leaves are `SoundNodeWave` references. Tails are empty (no editor `NodePositions`).
`FirstNode` histogram over 975 cues: Attenuation 756, Wave 96, Modulator 53, Random 36, Delay 19, Looping 7, Mixer 6. **Minimal custom cue = one Attenuation node whose `ChildNodes` is the wave**
(or the wave directly as FirstNode, 96 stock cues do that). Object references in props are int refs into the export/import tables.

### 2.3 How to get a custom sound heard (three routes)

| Route | Needs | Verdict |
|---|---|---|
| R-A replace the payload of an existing stock wave, same export, in `Startup_INT` | new props + bulk; move export to the end, patch export size/offset (builder already does) **plus the 4 bulk offsets** | **Smallest change, no new names/imports/exports.** Replaces the stock sound everywhere it is used (enemy hurt sounds etc.). |
| R-B new wave+cue exports inside a generated map package | `pkgmodel.addExport`, new names (`pkgmodel.addName`), imports for classes (`SoundNodeWave`, `SoundCue`, `SoundNodeAttenuation` in Engine) | Proven pattern for map content; plays from a Kismet `PlaySound` or an `AmbientSound` actor; a custom per-item sound needs a lua `set` of the cue reference. |
| R-C new exports in `Startup_INT` | table growth in a 569 MB file | Possible with `pkgmodel`-style tables-at-end; not done for Startup yet. |

Hooks that already exist in stock archetypes **[E]**: `DunDefOrc.HurtSounds=[SoundCue]`, `AudioComponent.SoundCue`. A runtime swap can be done from lua once the cue object is loaded
(`enemy:set("HurtSounds[0]", cue)`) **[U]**.

### 2.4 WAV import: the encoder problem

* No encoder here: no `ffmpeg`, `oggenc`, `sox` on PATH; Python 3.13 has no numpy/soundfile/pydub **[E]**. The Windows Media stack has no Vorbis encoder. Browsers can *decode* Vorbis (useful as a verifying oracle through the Browser pane) but not encode it (Chrome encodes Opus).
* **S1 (recommended first)**: accept `.ogg` (Audacity, ffmpeg, oggenc, any web converter produce them). Validate: Ogg capture pattern, first page BOS Vorbis id header (channels 1-2, rate), last page EOS, CRCs, no chained streams, serial any. Fill props from the granule. Cost: 2-3 days including tests (parse a stock payload and re-emit the identical export: byte-identical is achievable because nothing is derived beyond the three formulas above).
* **S2 own encoder**: a minimal Vorbis encoder in JS reusing the *setup header (codebooks, floors, residues, modes) copied from a stock wave of the same channel count*, so the decoder-side configuration is known good; we implement MDCT (two block sizes from the header), floor1 curve fit, residue VQ against the stock codebooks, packet/page writer. ~800-1200 lines. Verify by decoding in the browser (`AudioContext.decodeAudioData`) and by a small JS decoder or by comparison to the stock waves' spectra. 4-6 days; quality is a risk (use fixed quality only). **[I]** Not needed for the first release.

## 3. Skeletal mesh and animation

### 3.1 What the SkeletalMesh export contains **[E]** (`proto\skel*.js`, `bones.js`, `sword.js`)

Layout read from `DunDefOgre.Mesh.Ogre` (70 bones) and cross-checked on 742 exports (the bone table parsed on all 742, 0 failures). Offsets are inside the export *tail* (after the property list):

```
+0   FBoxSphereBounds  origin(3 f32) extent(3 f32) radius(f32)               28 bytes
+28  Materials         count(i32) + object refs (MIC/Material), 1..6 per mesh (655 meshes have exactly 1)
     Origin vec3 (12) + RotOrigin 3 x i32 (Pitch,Yaw,Roll in 65536 units) (12)     (stock tools/assets.js orient() uses these)
     RefSkeleton       count(i32) then per bone 52 bytes:
                         Name FName(8) | Flags i32 | Orientation quat xyzw(16) | Position vec3(12) | NumChildren i32 | ParentIndex i32 | BoneColor u32 (0xFFFFFFFF)
                       checked: Ogre bone 0 "Hips" quat (0,-0,0,-1), 4 children; bone 1 "LeftUpLeg" quat (.49,.51,-.49,-.51) parent 0.
     SkeletalDepth i32 (15 for Ogre), LODModels count (726 meshes have 1 LOD, 10 have 2, 6 have 3)
   per LOD (first LOD decoded on the Ogre, offsets reproduce the vertex buffer start exactly):
     Sections          count + 11-byte records: MaterialIndex u16, ChunkIndex u16, BaseIndex i32, NumTriangles u16, TriangleSorting u8
     IndexBuffer       bulk-style: elementSize i32 (=2) , count i32 (=3*triangles), then u16 indices
     (i32 0)  ActiveBoneIndices  count + u16 bone ids (70 = all bones for the Ogre)
     (i32 0)  Chunks   count (1) { BaseVertexIndex i32, RigidVertices count 0, SoftVertices count 0, BoneMap count + u16 bones (70),
                                    NumRigidVertices (2165), NumSoftVertices (2545), MaxBoneInfluences (4) }       (2165+2545 = 4710 = vertex count)
     Size i32 (0), NumVertices i32 (4710), (i32 0), RequiredBones count + u8 ids (70: 0..69)       ~16 more bytes not yet named
     GPU skin vertex buffer: bUseFullPrecisionUVs i32, bUsePackedPosition i32, Extension vec3 (1,1,1), Origin vec3 (0,0,0), stride i32 (32), count i32 (4710),
                       then count*stride bytes
     rest of the tail: second LOD / per-LOD extras / PerPolyBoneKDOP (not decoded)
```

* **Vertex record (stride 28+4*numUV for half UVs, i.e. 32 with one UV set)** **[E]** (the existing `assets.js skeletal()` renders meshes with it and the Ogre parse reaches it exactly):
  `TangentX u32 (packed 4 x u8) | TangentZ u32 (packed; normal is bytes 0-2 / 127.5-1) | InfluenceBones[4] u8 | InfluenceWeights[4] u8 | Position 3 x f32 | UV half2 (or f32 x2 when bUseFullPrecisionUVs)`.
  PC cooks store float positions even when the packed flag is set (as noted in `assets.js`).
* Not yet decoded exactly (honest gaps): the ~16 bytes between RequiredBones and the vertex buffer (probably `RawPointIndices` bulk header and `NumTexCoords`), the precise end of the LOD record
  (so LOD1/2 cannot be skipped by a parser yet), the per-poly KDOP block and the `Sockets`/`LODInfo`/`ClothTearFactor` property arrays are plain properties (decodable). The writer therefore starts with
  **byte-identical rebuild of stock single-LOD meshes: parse -> serialize -> compare on all 726 single-LOD meshes** as the acceptance test; the multi-LOD 16 are excluded until decoded.
* Bounds: weapon `sword02_SK` has bounds origin (55,0,1.7) extent (150,38,6), radius 155, **blade along +X, hilt at the origin, one bone "Bone01", 5 `SkeletalMeshSocket` objects** (effect/attachment points), Origin and RotOrigin zero;
  the component scale is 1.3 **[E]**. Accessories such as `Feathers_Zack.Items02.Item_02SK` have `RotOrigin (0,-16384,16384)` (a 90-degree roll baked in the mesh) **[E]**. A custom weapon must follow the stock axis convention.
* Chunk limits **[I]**: a chunk's bone map is limited by GPU skinning constants (stock chunks hold <= 75 bones; heroes have 71-77 bones so some are split). A re-skin keeps the stock chunk/bone-map structure to stay safe.

### 3.2 Which things bind a mesh to gameplay **[E]** (`proto\tmpl.js`)

* Enemy (`DunDefArchetypes.EnemyOrc`, class DunDefOrc): `Mesh = MySkeletalMeshComponent{ SkeletalMesh, AnimTreeTemplate = DunDefOrc.EnemyAnimTree, PhysicsAsset = ...bounds_pa, AnimSets=[...OrcBruiserAnims], Scale 14 }`,
  `DifficultyMaterials[Easy..Nightmare]` (MIC per difficulty), `HurtSounds=[SoundCue]`, `MyAudioComponent.SoundCue`, collision cylinder 60 x 130.
* Weapon (`DunDefEquipment.EquipmentSquire.BroadswordStyle2`, class HeroEquipment) -> `EquipmentWeaponTemplate` -> `WeaponMeleeSword_Style2` (class DunDefWeapon_MeleeSword) -> `Mesh = MySkeletalMeshComponent{SkeletalMesh = DunDefWeaponSwords.Mesh.SK.sword02_SK, Scale 1.3}`.
  The item also has `EquipmentIconMat` (a MIC: 2D icon) and `DroppedEquipmentTemplates` (pickup actor with its own `EquipmentInstanceMeshMaterial` MIC and particle effect). A custom weapon therefore touches: weapon SkeletalMesh (+ its MIC/texture), icon MIC/texture, pickup MIC.
* Hero skins are alternate full SkeletalMeshes (`Warden_Skins.Egyptian.Warden_Egyptian_SK`, `Sorceress_Skins.*`, 494 KB for `Warden_SK`), i.e. a skin = a re-skinned mesh on the stock skeleton, which is exactly route R1 below.

### 3.3 Animation format **[E]** (`proto\anim.js`, `anim2.js`)

* `AnimSet` = props only: `TrackBoneNames[]` (names), `Sequences[]` (object refs), `PreviewSkelMeshName`, `bAnimRotationOnly`; empty tail (`DunDefTowers.Anims.Striker_Tower_Anims`).
  The runtime links an AnimSet to a skeleton by bone *names*, so a re-skinned mesh with identical bone names plays all stock sets.
* `AnimSequence` props: `SequenceName`, `Notifies[]`, `SequenceLength`, `NumFrames`, `RateScale`, `RotationCompressionFormat` (`ACF_Float96NoW` in 3076/3078, `ACF_Fixed48NoW` in 2),
  `KeyEncodingFormat` (only 2 sequences set it: `AKF_VariableKeyLerp`; the other 3076 use the default), `CompressedTrackOffsets` (int array), no `RawAnimationData` in any of the 3078 (editor data stripped).
  Tail = 4 bytes + `TArray<BYTE>` (count + bytes): the CompressedByteStream (sample: 7428 bytes for a 30-frame, 17-track clip).
* **Track layout (resolved on `FairyDjinnPetAnims.AnimSequence_13`, 30 frames)**: `CompressedTrackOffsets = [count=4*tracks] then per track 4 ints: TransOffset, TransNumKeys, RotOffset, RotNumKeys`
  (offsets are byte offsets into the stream, the sample has 17 tracks = 68 ints).
  * Translation keys: `NumKeys * 12` bytes of xyz floats, no header (track 0: 30 keys = 360 bytes, values (-0.82,-19.2,0.37) ... plausible root offsets).
  * Rotation block when `NumKeys > 1`: **24-byte header = `Mins[3], Ranges[3]` floats, followed by `NumKeys * 12` bytes of xyz floats** (W rebuilt by the engine). The header equals the data's min and (max-min) exactly **[E]**
    (track 0: min (-0.5451,-0.2075,-0.0046), range (0.5357,0.2748,0.1179)). That explains the 384-byte rotation blocks (24+360).
  * One-key tracks (translation 1 key = 12 bytes) have no header. A rotation single-key block was not measured **[U]** (the sample has only 30-key rotations).
* The 2 `ACF_Fixed48NoW` sequences and the `AKF_VariableKeyLerp` ones (key-time tables) are not decoded; an importer never needs them (we always emit Float96 constant-rate keys).
  Effort to emit sequences: write the stream and the offset table, the four scalar props, notifies empty. Decode-and-round-trip over the 3076 float sequences is the acceptance test.

### 3.4 Routes for custom visuals on characters, enemies, weapons

| Route | What changes | New objects | Reuses | Effort | Risk |
|---|---|---|---|---|---|
| **R0 retexture** | new Texture2D + new/edited MIC pointing to a stock *skeletal-flagged* parent material | Texture2D, MIC | everything else | 1-2 d after Texture2D import exists | MIC static permutation (below); texture on SM3 path |
| **R2 weapon/prop from OBJ** | new 1-bone SkeletalMesh (all vertices weight 1.0 on bone 0), sockets copied from a stock weapon | SkeletalMesh (+ R0 assets) | weapon template, hero anims | 4-6 d | vertex/section/chunk serialization; axis convention; sockets for VFX; bounds |
| **R1 reskin stock skeleton** | new LOD geometry with weights onto stock bone indices (auto-weights or glTF `JOINTS/WEIGHTS` with a name map), keep RefSkeleton/Chunks structure | SkeletalMesh | AnimSet, AnimTree, PhysicsAsset, sockets | 6-8 d | weight quality; tangent basis; chunk bone-map <= 75; need hero/enemy visual test |
| **R3 new skeleton + animations (glTF)** | new RefSkeleton, AnimSet with sequences, AnimTree (state machine is data in the stock tree), PhysicsAsset | everything | little | 12+ d | AnimTree node graph, notifies (hit timing), root motion, ragdoll; game code expects named anims (`blocking_large`, `Cough`, `Shock`, attack arrays) |
| **R4 animation clips on a stock skeleton** | AnimSequence + AnimSet entry | AnimSequence | skeleton | 4-5 d | retargeting from glTF bones; name collisions with stock sequence names |

**MIC risk [E, I]:** `sword02_MIC` has `bHasStaticPermutationResource=true`, parent `DunDefWeaponMICs.Materials.weaponColorized_MAT` (a skeletal-flagged material). Shaders are not compiled by the game; they live in
`RefShaderCache-PC-D3D-SM3.upk` per (material, static-parameter set, vertex factory). A *clone* of a MIC that only changes `TextureParameterValues` should hit the same permutation **[I]**;
a MIC that changes static switches would not. The safest first test edits an existing MIC in place and swaps only texture references (test A3).

**Skeletal flag [E]:** of 755 Materials, 175 are flagged `SkeletalMesh`, 64 `SkeletalMesh+StaticLighting`, 10 `ParticleSprites+SkeletalMesh+StaticLighting` (249 total); 188 have no flags (they only work on static meshes).
Choose the parent from the 249 for anything on a skeletal mesh.

## 4. glTF as input

* glTF 2.0 (`.gltf` + `.bin` or `.glb`) is JSON + binary buffers: Node can parse it with no dependencies (accessors, bufferViews, `JOINTS_0`, `WEIGHTS_0`, skins with inverse bind matrices, animation channels with sampler input/output).
* Needed conversions: right-handed Y-up metres -> UE left-handed Z-up (units x100 or per stock scale; stock sword is ~150 units long; enemies use Scale 14 on the component), triangle winding, UV V flip,
  tangent basis (pack to the u32 tangent format; compute from UVs when the glTF has no tangents), 4 influences max, weights normalised to u8 summing 255, bone indices remapped to the chunk bone map,
  per-chunk bone limit 75 (split sections when exceeded), vertex count < 65536 per mesh (u16 index buffer, as every stock mesh uses `elementSize 2`) **[E for stock, I for the limit]**.
* Animation: sample every channel at the clip frame rate, convert per-bone local TRS into the stock bone local space (needs the reference pose delta), emit float keys; names via a user-edited map file for retargeting.

## 5. How custom assets attach to gameplay

### 5.1 Loading an extra package

Measured:
* `UDKGame\CookedMods` is empty; `UDKEngine.ini [Core.System] CachePath=..\..\UDKGame\CookedMods`, `CacheExt=.upk`; the exe has the workshop path format `%sCookedMods%s%s-%llu_Published.upk` and `GetModMapNames` **[E strings]**. There is also `UDKGame\DLC\PC\<Name>\<Name>__UDKGame.ini` (two stock DLCs with a `DlcId`) and `[Engine.PackagesToAlwaysCook]`-style lists in the ini; the exe also has `Engine.PackagesToFullyLoadForDLC` **[E strings]**. None of it has been tried with a custom file **[U]**.
* A **new map `.upk` copied into `CookedPCConsole` before the game starts is found and loaded** (05-ingame-results.md: `FG_S0..S4` PASS), and objects *inside it* (new `StaticMeshActor`, materials, scaled collision cube) work. A file copied while the game runs is not found.
* The three stock maps checked (`DD_Lev_02`, `EmeraldCity`, `DD_Arabia`) import only from packages that are forced-export packages inside `Startup_INT` or from Engine/Core (`DD_Lev_02_Geo` is a sub-package *inside* `DD_Lev_02.upk`, no such file exists in the folder) **[E]** (`research\newmaps\scripts\hist.js`). So **a map importing from a standalone custom package is an unproven resolution path [U]**.
* `forge.find(path)` only finds objects that are already loaded in memory (name index of GObjects); it does not load packages and a bad path crashed the game once **[E]**. Whether lua can load a package at runtime by calling the engine's native `DynamicLoadObject`/`LoadPackage` through `forge.call` is untested **[U]**; script-defined functions are hookable, natives are not (MODDING.md), and no `forge.load*` exists.

Ranked plan:
1. **Embed in the map package** (proven container): custom meshes, textures, MICs, cues for generated maps live in the same `.upk` as exports. Zero resolution questions.
2. **Replace in place inside `Startup_INT`** (the tool already rewrites and the game accepts an uncompressed rewritten Startup): swap payload of an existing Texture2D/SoundNodeWave/StaticMesh/SkeletalMesh export and retarget stock MIC texture references. Needs no new names/imports/exports. Items, enemies and sounds then change *everywhere* (a reskin pack), and `forge.find` sees them. Needs the moved-export bulk-offset fix (2.1) and a backup/restore (the tool already has one).
3. **Append new exports to `Startup_INT`** (pkgmodel's tables-at-end technique applied to Startup): new weapon meshes/MICs/icon textures become real, findable objects, templates can reference them; new item templates would still need hero-manager registration for saves (save files store templates by `equipmentTemplateUniqueID`, so a template unknown to the hero manager is lost on reload **[I]**).
4. **Standalone mod package** (`CookedMods` or `CookedPCConsole`) loaded by a map import or runtime call: experiment in `04` tests A2/A7 before depending on it. The loader could also gain a native `forge.loadpackage` (hook of the engine's package loader found by signature scan); that is reverse-engineering work in the C++ proxy (32-bit and 64-bit), est. 5+ days, **[U]**.

### 5.2 Custom items, armour, weapons

`customitems.lua` creates an item with `ServerCreateDroppedEquipment(template, pawn, ...)` then `obj:set(field, value)` on `MyEquipmentObject` (name, level, damage, colour, stat modifiers) **[E]** (MODDING.md "Custom items"). Mesh/material are not fields it sets today.

* Cheapest visible change: **colour** (`PrimaryColorOverride`), already shipped. Mesh change at runtime would be `obj:set("EquipmentWeaponTemplate", otherWeaponTemplate)` (a stock weapon of another style) **[U]**; this alone already gives "sword shaped like another weapon".
* A custom mesh/texture item = new weapon archetype `WeaponMeleeSword_Custom{Mesh.SkeletalMesh=<new SK>}` + new `HeroEquipment` item + icon MIC. With route 2 (replace stock `sword02_SK` payload + `sword02_MIC` texture) the item `BroadswordStyle2` itself looks new in every save: **no template or save change needed**. This is the recommended first "custom weapon".
* The item's saved identity is the template id; a visually new item that must coexist with the stock one needs route 3 plus hero-manager registration, or a runtime lua rule "when an item named X is equipped, set the weapon component's SkeletalMesh to cue Y" (SkeletalMeshComponent `SetSkeletalMesh` is script/native **[U]**).
* Armour/accessories: stock accessories are 1-bone meshes (`Feathers_Zack`, `Masks_Anton`, `Bracers_Anton` packages) **[E]**, so R2 applies; heroes' armour is mostly material/colour, not geometry **[I]**.

### 5.3 Props in generated maps

Generated maps place `StaticMeshActor`s from the kit (proven: 8 actors, collision works, lit) **[E]** (05). A custom OBJ prop = one new StaticMesh + (Texture2D + MIC) *inside the map package*, referenced by the actor's `StaticMeshComponent`. Collision for custom props: copy the stock trick (hidden scaled `DunDefMisc.CollisionCube`) because cooked PhysX data cannot be authored **[E]** (research 03-lighting). Prop sounds: `AmbientSound` actor with a custom `SoundCue` (route 2.3 R-B). Lighting needs the map's `LightingChannels` fix already in `mapgen.js`.
Static lighting caveat: a custom static mesh has no lightmap; the generated dynamic lights light it (L2 in 05) **[E]**.

## 6. Recommended staged plan with estimates

| Stage | Deliverable | Offline acceptance | Gate in game | Days |
|---|---|---|---|---|
| S0 | bulk-offset fix in a `moveExport` helper; round-trip **parse -> serialize -> byte compare** for all 1375 waves (formula is closed) | 1375/1375 identical | none | 1 |
| S1 | `.ogg` -> SoundNodeWave (+ minimal SoundCue) as (a) in-place replacement, (b) new exports in a map package; CLI `asset-cli sound` | stock wave rebuilt identically; new wave parses back; Ogg validator tests | 04 A5, A5b | 2 |
| S2 | retexture: PNG -> Texture2D (sibling) + MIC clone with new TextureParameterValues; in-place MIC edit | MIC parse/rebuild identical; param swap | A1, A3 | 2 |
| S3 | 1-bone SkeletalMesh from OBJ (sections, 11-byte records, index bulk, chunk with all 70 -> 1 bone map, vertex buffer, RequiredBones, sockets copied from a donor weapon, bounds); first **byte-identical rebuild of the 324 stock 1-bone meshes** | 324/324 identical, then generated mesh renders in `assets.js` preview | A4 (weapon) | 4-6 |
| S4 | decode the remaining LOD tail (16 bytes, KDOP, LOD>1); rebuild identical for all 742 | 742/742 | none | 2 |
| S5 | reskin: glTF/OBJ + weights -> stock-skeleton mesh (auto-weights or glTF joints with a name map), tangent basis, chunk splitting | skinned preview in the tool; weights sum 255; bone ids valid | A6 (enemy or hero skin) | 6-8 |
| S6 | animation: glTF -> AnimSequence/AnimSet for stock skeleton; decoder + re-encoder round-trip on 3076 float sequences | 3076/3076 identical | A6b | 4-5 |
| S7 | Vorbis encoder (WAV import) | decodes in browser, spectral check | A5 with generated tone | 4-6 |
| S8 | standalone-package loading (CookedMods / import / `DynamicLoadObject` / native loader) | n/a | A2, A7 | 3-5 (unknown) |
| S9 | brand-new skeleton + AnimTree + PhysicsAsset | n/a | later | 12+ |

Dependencies: S2/S3 need the Texture2D and StaticMesh work of the sibling workers (vertex tangent packing, DXT, bulk flags). S0 is independent.

## 7. Risks (ranked)

1. **Extra-package resolution [U]**: standalone custom packages may not load as imports; mitigated by embedding/replace-in-place. Decide at gate A2.
2. **Skeletal vertex/chunk format [E partially]**: a wrong byte in the LOD record crashes at load or draws garbage; mitigated by the byte-identical rebuild of 742 stock meshes before any generation.
3. **Material permutation [I]**: new MIC with different static switches has no cooked shaders; keep static parameters identical, parent from the 249 skeletal-flagged materials.
4. **Startup patching [E]**: Startup rewrite is 569 MB and the loader already trusts it (05); growth of tables is new. The bulk-offset fields (2.1) must be right; replace-in-place keeps tables unchanged.
5. **Saves [I]**: items whose template is not in the hero manager vanish on reload; prefer replace-in-place or lua-side cosmetic swap.
6. **Audio quality/encoder [I]**: the S2 encoder can sound poor; ship S1 (ogg in) first.
7. **Multiplayer [I]**: clients load the same files; a modified Startup or extra package must be identical on every machine or GUID/size checks fail (see GuidCache notes in research 03-lighting). Single-player/host only for now.
8. **Do not call `forge.find` on a path that may not exist** (crash, 05). Use `pcall` is not enough (access violation).

## 8. Prototypes in `research\assets\proto\` (read-only, run with `node <file> [pkg-or-path]`, ~20-60 s each because `Startup_INT` is decompressed in memory)

| File | What it shows |
|---|---|
| `survey.js` | class histogram of audio/anim/mesh classes of a package |
| `snd.js`, `snd2.js` | SoundNodeWave props, sizes, bulk headers, prop-set histogram |
| `ogg.js`, `ogg2.js`, `ogg3.js`, `bulkoff.js` | Ogg parse (1375/1375 OggS), RawPCMDataSize/Duration formulas, exact tail length, bulk offset fields |
| `cue.js` | SoundCue + child node props, FirstNode histogram |
| `skel.js`..`skel9.js`, `bones.js`, `sword.js` | SkeletalMesh head, RefSkeleton (52 B bones), sections, index buffer, chunk, vertex buffer position; bone/LOD histograms; sword bounds |
| `anim.js`, `anim2.js` | AnimSequence props/stat, track offsets, rotation header = mins/ranges proof |
| `tmpl.js` | dump a template/archetype and its child components (item and enemy chains) |
| `matflags.js` | Material `bUsedWith*` histogram and a MIC parent chain |
