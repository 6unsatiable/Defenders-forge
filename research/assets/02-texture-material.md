# Research assets 2: Texture2D and Material(Instance) - native layout, serializers, generator

Date 2026-12-15. Code: `server/assetgen/{png,dxt,texture2d,material,pkgnew}.js`, CLI `tools/asset-cli.js` (`texture ...`, `material ...`), tests `tests/assetgen-texture-tests.js` (76 checks, all pass; `--full` adds all of Startup_INT).
Everything below was measured on the real game packages in `UDKGame\CookedPCConsole` (read only). **The game was not launched.** Status tags: **[E]** measured offline on real data, **[T]** proven by a passing offline test,
**[H]** hypothesis, needs the in-game test in section 9.

## 0. Result in one table

| Question | Answer |
|---|---|
| Can we write a Texture2D the engine format accepts? | The serializer reproduces **45,204 of 45,204** stock Texture2D exports byte for byte (every package of `CookedPCConsole` plus Startup_INT; the only exception is `Engine.Default__Texture2D`, a class default object with no native data) **[T]**. Generated textures use exactly the same layout. Whether the engine renders them is **[H]** (test T1). |
| Formats | DXT1, DXT5, A8R8G8B8, G8, V8U8 (the five the game ships, DXT3 never occurs). DXT1/DXT5 encoder with range fit + least squares refinement, plus decoder for all of them **[T]**. |
| PNG input | every legal PNG: colour types 0/2/3/4/6, bit depths 1/2/4/8/16, Adam7 interlace, tRNS (palette alphas and colour keys), all 5 filters **[T]** (90 generated colour type x depth x interlace x size combinations). |
| Mips | full chain by box (default), triangle or Lanczos-3, alpha-weighted, optional linear-light and tiling-aware; count and dimension rules identical to the stock cooker (verified on all 45,204) **[T]**. |
| NPOT | **all 45,204 stock textures are power-of-two** (0 exceptions, max 4096, 7,806 have a single mip) [E], so we resample NPOT input to a power of two (nearest, down, or up), default clamp 2048 (`--max-size 4096` allowed). |
| Material | A new `Material` needs compiled shaders -> impossible offline. A **MaterialInstanceConstant** over a stock parent needs none. We emit the minimal 249-stock-MICs form (no static permutation) **[E]**; the engine accepting our copy is **[H]** (test T2). Parents: `EngineMaterials.EmissiveTexturedMaterial` (unlit, full bright, **param `Texture`**) and `Base_Materials.StaticMeshes.StaticLit.SM_Opaque_Lit` (lit, **param `DiffuseMap`**, [H]). |
| Output | a standalone package (`pkgnew.js`: valid empty v679 package built from scratch) or any `Pkg` (a map) via the append strategy; `fixOffsets()` writes the absolute bulk offsets after layout **[T]**. |

## 1. Texture2D native layout [E][T]

Export data of a `Texture2D` (cooked, v679):

```
int32   head                      object slot: sequential small numbers in stock (0x12, 0x13 ...), we write -1 (same as the 154 non-net objects of a map)
        tagged property list      ... None
FByteBulkData SourceArt           16 byte header {flags, elementCount, sizeOnDisk, offsetInFile} (+ payload only if flags allow it).
                                  Stock cooked: ALWAYS {0, 0, 0, offset = absolute file position right after this header} (45,204 of 45,204)
int32   mipCount
mipCount x { FByteBulkData (16 byte header [+ payload inline]), int32 SizeX, int32 SizeY }
FGuid   TextureFileCacheGuid      16 bytes (random per texture in stock)
int32   0                         always 0 (45,204 of 45,204), looks like an empty trailing array
```

Bulk data header: `flags, ElementCount (uncompressed bytes), SizeOnDisk (bytes stored / compressed size), OffsetInFile`. Flags seen on mips: **0x00** inline raw (319,245 mips),
**0x11** = stored in a `.tfc` file AND LZO compressed (73,412), **0x21** = separate + unused/empty (84; payload fields hold the marker `elements 0, disk -1, offset -1`, e.g. `Summoner_Summons.Wyvern_n`). `0x01` = `BULKDATA_StoreInSeparateFile`, `0x10` = LZO, `0x20` = unused (names from the UE3 source, only the combinations above occur).
Inline payload follows its header when `flags & 0x21 == 0` and has `SizeOnDisk` bytes. For flag 0x11 the header's offset is the position inside `<TextureFileCacheName>.tfc` (`server/assets.js pixels()` reads these).

**OffsetInFile of an inline mip is the absolute position of its payload in the (decompressed) package file** (identical to `export.offset + position inside the export + 16` for all 319,245 inline mips; the test serializes
every texture with `fileOffset = export.offset` and compares). The loader may ignore it for packages with the lazy-loading-disallowed flag (0x80000, which our container keeps), but a texture that streams (no `NeverStream`) is re-read by offset, so we always write the correct value.
`Pkg.serialize()` decides where appended exports land, so `texture2d.fixOffsets(buffer, Pkg)` re-parses the finished file and rewrites exactly those offset fields (same size, no relayout).
Moving a stock texture by N bytes changes only the 4-byte offset fields of its inline bulks (tested: `diff <= 4 * (inline mips + 1)` for every texture) **[T]**.

Mip rules (hold for every texture with more than one mip, 0 exceptions) **[T]**:
* `mipCount = floor(log2(max(SizeX, SizeY))) + 1` (a 1024 texture has 11 mips); textures with a single mip are UI / `CompressionNoMipmaps` textures.
* mip `l` stores dimensions `max(min, size >> l)` per axis where `min` = 4 for DXT formats (so a 1024 DXT1 ends with three 4x4 mips of 8 bytes) and 1 for A8R8G8B8 / G8 / V8U8.
* `ElementCount` = bytes of that level (DXT1 8 bytes / 4x4 block, DXT5 16, A8R8G8B8 4/pixel, G8 1, V8U8 2). `MipTailBaseIdx` property = `mipCount - 1`.
* Streaming: the first (largest) mips of big textures are in the `.tfc` (flags 0x11), the small tail is inline. A texture with **all** mips inline and no `TextureFileCacheName` is normal: **`TextureFileCacheName` is present on 44,181 textures and missing on exactly the 1,023 that carry `NeverStream=true`** (font pages, UI: `DunDefFonts...PageA`) [E]. That is the form we generate (NeverStream, no TFC name, all mips inline).

Properties (counts over all 45,204): `SizeX SizeY OriginalSizeX OriginalSizeY Format MipTailBaseIdx` always; `TextureFileCacheName`, `UpdateGUID` very common; `SRGB` (=false on normal/spec/mask maps), `UnpackMin[0..2]` (-1, normal maps), `CompressionSettings`
(TC_Normalmap, TC_NormalmapUncompressed, TC_Grayscale, TC_OneBitAlpha ...), `LODGroup` (TEXTUREGROUP_World/UI/Weapon/Character/Skybox/...), `NeverStream`, `AddressX/Y` (TA_Clamp), `CompressionNoMipmaps`, `CompressionNoAlpha`,
`MipGenSettings` (TMGS_Sharpen*), `bGlobalForceMipLevelsToBeResident`, `AdjustHue/Brightness`, `LODBias`, `RenderingMipBias`. `Format` / `CompressionSettings` / `LODGroup` / `AddressX` are ByteProperty with an 8 byte enum-name payload
(`EPixelFormat`, `TextureCompressionSettings`, `TextureGroup`, `TextureAddress`); `UpdateGUID` is a StructProperty `Guid`.

What we write (`addToPackage`): `SizeX SizeY OriginalSizeX OriginalSizeY Format UpdateGUID MipTailBaseIdx` + `SRGB=false` when not colour + `NeverStream=true` (default; no streaming, all mips inline) + optional
`CompressionSettings LODGroup AddressX/Y UnpackMin CompressionNoMipmaps`. Presets (`kind`): `color`, `normal` (V8U8, TC_NormalmapUncompressed, WorldNormalMap group, UnpackMin -1x3, SRGB off - the exact set of the 119 stock V8U8 textures),
`grey` (G8, TC_Grayscale), `ui` (one mip, clamped, UI group, CompressionNoMipmaps). Export: class `Engine.Texture2D` (import), flags `0x000F000400000000`, ExportFlags 1 (ForcedExport) - what stock textures use.

Stock census (45,204): LODGroup set on 26,764 (WorldNormalMap 9,367, UI 6,779, WorldSpecular 6,471, ProcBuilding_Face 970, Weapon 730, ...), CompressionSettings set on 11,356 (TC_Normalmap 10,027, TC_OneBitAlpha 853, TC_Grayscale 229, TC_NormalmapUncompressed 119, TC_NormalmapAlpha 84, ...); top sizes 1024x1024 (18,008), 512x512 (10,096), 256x256 (3,866), 128x128 (3,794), 1024x512 (3,556), 2048x2048 (526). Formats: DXT1 37,851 | DXT5 5,783 | A8R8G8B8 1,255 | G8 196 | V8U8 119.

## 2. The serializer and its acceptance test

`texture2d.parse(pkg, ref)` -> `{head, props, src, mips[{flags, elements, disk, offset, data|null, w, h}], rest(20 bytes), width, height, format}`; `serialize(pkg, model, {fileOffset})` writes it back.
Properties are kept as raw tagged properties (`Pkg.readProps/writeProps`), so unknown properties round trip untouched.

Acceptance (test section "Real Texture2D exports", and the full scan): parse -> serialize **identical** for 45,204/45,204 textures, also with `fileOffset = export.offset`, and `validate()` (counts, dimensions, byte sizes, offsets) accepts all of them **[T]**.
`node tools/asset-cli.js texture verify <pkg>` runs this on any package.

## 3. PNG, mips, NPOT, sRGB

* `png.decode` returns straight-alpha RGBA8; 16 bit is rounded to 8 bit; gamma / ICC chunks are ignored (the SRGB flag of the texture is the caller's decision, colour textures default to SRGB=true, i.e. the file is treated as sRGB like the stock diffuse maps).
* `resize()` is separable (box / triangle / Lanczos-3), works on alpha-premultiplied floats so transparent texels do not bleed black, optional `linear` (filter in linear light, sRGB->linear->sRGB) and `wrap` (tiling images filter across the seam; default on for mips).
* Mip default is the exact 2x2 box (each level from the previous), `mipFilter: 'lanczos'` resamples each level from the base.
* Non power of two: `npot: 'stretch'` (nearest power of two by log distance, default), `'down'`, `'up'`; `maxSize` default 2048. DXT needs >= 4 on both sides: smaller images are enlarged (2x2 -> 4x4, tested).
* Orientation: no flip. PNG row 0 is the top row, the DXT blocks are stored top row first; checked visually with an up-arrow test image (`research/assets/samples/grid256.png`, round trip through DXT1 keeps the arrow upright) and numerically in the tests.

## 4. DXT encoder (server/assetgen/dxt.js)

Per 4x4 block: mean + covariance principal axis (power iteration) -> extreme points projected on the axis -> 565 quantisation, both endpoint orders tried -> nearest palette index -> up to 4 rounds of least squares endpoint refinement from the
assigned indices (keeps the best error). Colour error weights default to perceptual (0.299/0.587/0.114 x3). DXT1 uses the 3-colour + transparent mode when a block has alpha < 128 (the engine's `TC_OneBitAlpha` textures).
DXT5 alpha: 8-value mode vs 6-value+0+255 mode, best squared error. Edge blocks repeat the border pixel. Fully deterministic. Decoder: integer palette (`(2a+b)/3` truncated like the D3D reference), 3-colour mode, DXT3 explicit alpha.

Measured quality **[T]**: flat colours within 565 quantisation (white/black/red exact), two-colour blocks exact, a smooth 64x64 RGB gradient 38+ dB PSNR, white noise ~13 dB (worst case, DXT1 cannot do better), DXT5 alpha ramp max error <= 9, exact 0/255 alpha kept.
Re-encoding 60 stock DXT1 mips (already DXT-quantised data, so a perfect encoder would reach infinity): mean **50.3 dB**, minimum **41.0 dB**. A noisy 1024x1024 with the full mip chain takes about 4 s (pure JS).
PF_A8R8G8B8 is exact BGRA (the stock byte order is B,G,R,A), PF_G8 is Rec.601 luma, PF_V8U8 stores signed x,y of a tangent-space normal map from the RGB of the input.

## 5. MaterialInstanceConstant

### 5.1 Why a MIC
A `Material` export ends with a compiled `FMaterialResource`; the shaders are in the cooked shader caches. We cannot compile HLSL offline, so a new Material would be shaderless. A MIC with **no static permutation** is rendered with the parent's compiled resource;
only its parameter values change. In Startup_INT 2,501 MICs exist, 2,252 have `bHasStaticPermutationResource=true` (their parents have static switches and a cooked permutation) and **249 have no static permutation** (parents without static params): that is our form **[E]**.

### 5.2 Layout of a no-static MIC **[E]**
`int32 head`, then tagged properties, native tail = **0 bytes** (stock: `Barbarian.Materials.icons.hawk_MIC`, `DunDefVFX.Materials.Player.rings_Prevention_MIC`):
```
TextureParameterValues   ArrayProperty: int32 count + per element its own tagged list { ParameterName NameProperty, ParameterValue ObjectProperty, ExpressionGUID StructProperty Guid, None }
ScalarParameterValues    same, ParameterValue FloatProperty
VectorParameterValues    same, ParameterValue StructProperty LinearColor (4 floats)
Parent                   ObjectProperty (import of the parent Material)
ReferencedTextureGuids   ArrayProperty: count + 16 bytes per entry (stock: one zero GUID per referenced texture)
ParentLightingGuid       Guid = the parent's LightingGuid
LightingGuid             Guid (random)
[LastModifiedParentGUID, ModificationGUID  editor bookkeeping, optional]
```
Export flags stock `0x000F000400000000/0x000F000500000000`, ExportFlags 1; we use `0x000F000500000000`, ExportFlags 1. Parent import: `Package` chain (Core.Package imports) then the leaf with class `Material` in package `Engine`.
`ExpressionGUID` = the GUID of the parent's `MaterialExpressionTextureSampleParameter2D` with that name (the engine looks parameters up by name; we still copy the real GUIDs, table in `material.js`, obtained with `material.listParameters`).

### 5.3 Stock parents (read from Startup_INT with `node tools/asset-cli.js material params <path>`)
| key | path | what it is | parameters |
|---|---|---|---|
| `unlit` | `EngineMaterials.EmissiveTexturedMaterial` | opaque, `MLM_Unlit`, EmissiveColor = texture parameter, 528 bytes, no static params, no `bUsedWith*` flags (valid for StaticMeshComponents), LightingGuid `d3f90f4d...` | texture **`Texture`** only. Full bright, independent of any light - the safest choice and what "emissive" means here |
| `lit` | `Base_Materials.StaticMeshes.StaticLit.SM_Opaque_Lit` | the artists' static mesh master, `bUsedWithStaticLighting` + skeletal, 45 StaticSwitch params ALL default false | textures `DiffuseMap` (`34b90192...`), `NormalMap`, `MergeMap`; tint / spec / emissive tweakers sit behind static switches and cannot be reached without a static permutation. **[H]**: with all switches false the default permutation shows `DiffuseMap` lit |

Checked and rejected as parents: `Base_Materials...SM_Opaque_Unlit` (4 static switches; usable as plain material only), `BaseMaterials.Lit_Surface_Opaque` (78 params, static switches), every material with `bUsedWithSkeletalMesh` as the only usage flag (a StaticMesh would fall back to the default material),
all particle / additive / translucent materials. There is no stock lit opaque static-mesh parent without static switches.
Tint / brightness: `material.tintImage(img, [r,g,b])` bakes a colour multiplication into the texture (offline substitute for a missing tint parameter). Translucent / masked materials: no simple stock parent verified, not offered.

### 5.4 Not available
New Material graphs (shaders), static switch overrides (need cooked permutations), MaterialInstanceTimeVarying, cube maps (`TextureCube`, not implemented), render targets.

## 6. Containers (server/assetgen/pkgnew.js, texture2d.fixOffsets)
`newPackage(name, {seed})` builds a valid empty uncompressed package from scratch: 125 byte header (tag `9E2A83C1`, version 679/2, folder "None", flags `0x208a0009`, one generation, engine 6262, cooker 105, PackageSource, no tables), and wraps it in `Pkg`.
`Pkg.serialize()` then appends the export data and writes names/imports/exports/depends behind it (the append strategy that worked for generated maps, `research/newmaps/05`). `TotalHeaderSize` stays 125 (the maps do the same with their stock header size).
`addPackage(pkg, name)` adds a top-level `Package` export (ForcedExport, data = -1 + `None`) so textures/MICs can live inside a **map** too: tested on `DD_BurningArena` (3 exports added, all 33+ stock textures still byte identical, only our texture needed an offset fix) **[T]**.
`opts.seed` makes every GUID reproducible: the same input gives the same bytes **[T]**.

## 7. CLI
```
node tools/asset-cli.js texture build art.png --out D:\ddassets\out [--name N] [--package FG_Tex_N] [--format PF_DXT5] [--no-mips] [--mip-filter lanczos] [--npot down] [--parent lit] [--tint 1,0.8,0.8] [--seed text]
node tools/asset-cli.js texture info|verify <pkg> ; texture extract <pkg> <Tex.Path> --out f.png [--mip N] ; material parents|params|info
```
`--out` inside the game folder is refused. Sample outputs: `D:\ddassets\out\FG_Tex_checker64.upk` (64x64 DXT1 7 mips + MIC), `FG_Tex_grid256.upk` (256x256, 9 mips + MIC), sources `research/assets/samples/*.png` (`make-test-pngs.js`).

## 8. Proven offline vs hypothesised

Proven offline: the Texture2D layout and its byte-exact serializer (45,204 real textures); bulk offset semantics; mip/dimension/size rules; PNG decoder; DXT codecs and their quality; MIC layout equals the 249 stock no-static MICs (property set, array element shape, empty tail);
generated packages re-parse, validate, are deterministic and embed into a real map without disturbing it.
Hypothesised: (a) the engine accepts a Texture2D with `head = -1`, no `TextureFileCacheName`, `NeverStream=true`, all mips inline (stock font pages do the same, but with their own head); (b) `TotalHeaderSize = 125` with tables at the end for a *standalone* asset package (maps proved it only for a stock-sized header);
(c) a MIC in our package resolves `EngineMaterials.EmissiveTexturedMaterial` through Startup_INT (the same path stock maps use for `EngineMaterials.DefaultMaterial`); (d) the `lit` parent default permutation; (e) cross-package references (a map importing `FG_Tex_x.Name` from a separate asset package) - the loader must find `FG_Tex_x.upk` at start, same rule as maps (file must exist before the game starts).

## 9. In-game test plan (texture / material part; fits ladder A1-A2 of `04-ingame-test-plan.md`)

Files exist before the game starts; copy to `CookedPCConsole`, delete afterwards, one change per run, control screenshot of the stock object first. Inputs: `D:\ddassets\out\FG_Tex_checker64.upk`, `FG_Tex_grid256.upk` (md5 recorded in the results file).

| id | change | how to look | pass | if it fails |
|---|---|---|---|---|
| T0 | none | stock `map CAMPFF waves=3`; screenshot a stock wall | baseline | - |
| T1 | **map with embedded texture + MIC**: build a map (mapgen) and add `FG_Assets` container + `FG_Test_d` + `FG_Test_MIC` with `Layout`/mapgen's mesh `material` override pointing at the MIC (the map must `addPackage` + `addToPackage` + `addMIC` in the same `Pkg`, then `fixOffsets`) | hero next to the floor cube; screenshot; bridge: read the component's material | map loads, no crash, the floor shows the checker (colour cells, orientation mark top-left of the texture, correct way up), not the grey default material | if the default material shows: check the MIC `Parent` import resolved (bridge), then try `plain`/`unlit` parent; if a crash: bisect texture-only (assign texture through a stock `EmissiveTexturedMaterial` instance) vs MIC |
| T2 | same map with the `lit` parent and the dynamic lights of mapgen | screenshot | floor lit, not black, diffuse = checker | if black/default: use `unlit`; record |
| T3 | **standalone** `FG_Tex_checker64.upk` in `CookedPCConsole` + a map whose prop material is an IMPORT `FG_Tex_checker64.checker64_MIC` (add the import chain by `pkg.ensureChain`) | screenshot | loads and shows the texture (proves a separate asset package is found by name and its 125 byte header form is accepted) | if the import fails to resolve the object is None -> default material: look in the log for the package name |
| T4 | 256x256 grid texture, 9 mips | screenshot at 3 distances | mips fade without garbage; orientation arrow upright | mip bytes wrong -> `texture verify` + re-run with `--no-mips` |
| T5 | PF_DXT5 alpha texture (needs a masked/translucent parent: none verified) | skip until a parent exists | - | - |
| T6 | `kind: normal` on `lit` NormalMap | lighting changes | no crash | - |

Observables worth logging with the bridge: component `Materials[0]` path, `Texture2D.SizeX`, `Format`, `ResidentMips`.

## 10. Known gaps / next steps
* No TextureCube, no source-art storage (SourceArt is always empty, like the stock cooked files), no `.tfc` writing (not needed: inline mips).
* A parent with a tint vector and an opaque lit result would need a material the artists made without static switches - none exists; options are baking (done) or later a Startup_INT patch that adds a new Material (needs shader cache entries: out of scope).
* `texture2d.mipPixels` cannot decode LZO inline mips (none exist inline in stock) or `.tfc` mips (assets.js does that).
* The doc `docs/custom-assets.md` and the shared ladder file are owned by others; this file is the texture/material section.
