# Custom assets and art (tool page **Assets**)

Bring your own **meshes** (Wavefront OBJ) and **textures** (PNG) into Dungeon Defenders content. The tool converts them into the game's own object types, builds a package, and lets generated maps (level editor) use them as props.

Files: `web/assets.html`, `web/assets-page.js`, `web/assets-render.js` (page and software preview), `server/ext/assets-import.js` (routes), `server/assetgen/pack.js` + `packcli.js` (projects -> packages), `server/assetgen/{staticmesh,meshpkg,obj,collision,texture2d,dxt,png,material,pkgnew}.js` (the writers), `tools/asset-cli.js` (command line), `tests/assets-import-tests.js`. Research and formats: `research/assets/01-staticmesh.md`, `02-texture-material.md`, `03-skeletal-sound.md`, `04-ingame-test-plan.md`.

## Status in one table

| Part | Offline (proven by tests) | In the game |
|---|---|---|
| StaticMesh from OBJ (vertices, tangents, UV sets, vertex colours, sections, kDOP, box / hull collision) | every stock mesh re-serializes byte-identical; generated packages re-parse and validate; a stock mesh exported to OBJ and imported again has the same triangles and winding | **loaded and drawn (64-bit, 2026-12-15)**: cubes, a two-material tower and a re-imported stock mesh; hull and no collision work; the raw box collision did not and was replaced (see `research/assets/05-ingame-results.md`) |
| Texture2D from PNG (DXT1, DXT5, uncompressed, G8, V8U8 normal maps, mip chains) | every stock Texture2D re-serializes byte-identical; DXT encoder quality measured (stock DXT1 re-encoded: 41-50 dB) | **drawn (64-bit)**: DXT1 with mips, DXT1 without, A8R8G8B8, DXT5; the engine reads back the format / size / mip tail we wrote. Alpha is ignored by the unlit parent (a half transparent PNG is solid) |
| Material | a MaterialInstanceConstant over a stock parent material (new Materials need shaders cooked by the editor, impossible offline) | **resolved and drawn (64-bit)**: unlit parent with `Texture`; the `lit` parent (`SM_Opaque_Lit`, `DiffuseMap`) loads and draws, light response not told apart |
| Embedded in a generated map (props) | the map validator accepts it, stock exports stay byte-identical, builds are repeatable | **yes (64-bit)**: A1 passed, then stock map and back, no crash. 32-bit not run |
| Loose package in `CookedPCConsole` that other packages import | builds, validates | **unknown** (test A2); the Install button is off for this reason |
| SkeletalMesh (animated, weapons) and SoundNodeWave | research only: `research/assets/03-skeletal-sound.md` | no |

What is marked "not yet" is still a hypothesis. The 64-bit in-game results are in `research/assets/05-ingame-results.md`. The page and every build report say so.

## Workflow (the Assets page)

1. **Create a project** (left, top). A project is one package: `FG_Assets_<Name>.upk`.
2. **Drop `.obj` and `.png` files** on the page (or click the drop area). A PNG becomes a texture plus an *unlit* material of the same name with `_Mat`; an OBJ becomes a mesh with box collision. Files are checked immediately: friendly messages for wrong formats, empty OBJs, broken PNGs, files over 3 MB (the browser upload limit; use `tools/asset-cli.js pack init` for bigger files).
3. **Pick an entry** (left lists) and change its **options** (right). Everything is saved a moment after each edit, then re-checked and re-previewed.
4. **Preview** (centre). *Mesh*: a software renderer (no WebGL): drag to rotate, wheel to zoom, arrow keys when focused; options *textured*, *wireframe*, *mark back faces* (faces seen from behind are painted red: a mostly red mesh is inside out, try another axes option), *bounds*. *Texture*: the **compressed result** decoded again, so you see the artefacts the game would show; channel view (RGB, alpha, R, G, B) and zoom; the line below gives source size -> final size, format, mip count and bytes.
5. **Checks** (right) list errors (the build is refused) and warnings (it still builds).
6. **Build package** writes `data/assets-out/FG_Assets_<Name>.upk` and a `.report.json` (objects with their object paths, warnings, the hypotheses). *Repeatable (seed)* makes the output byte-identical between builds.
7. **Use it in a level** (below), or take the `.upk` (Download).

## Options

### Texture

| Option | Values | Notes |
|---|---|---|
| Purpose (`kind`) | colour, normal, grey, ui | normal -> V8U8, no sRGB, normal-map settings; grey -> G8; ui -> no mips, clamped; presets copy the property sets of stock textures of the same purpose |
| Compression (`format`) | auto, `PF_DXT1`, `PF_DXT5`, `PF_A8R8G8B8`, `PF_G8` | auto = DXT1, or DXT5 when any pixel is not opaque |
| Largest side (`maxSize`) | 256 to 4096 | bigger images are scaled down (stock textures are at most 4096) |
| Odd sizes (`npot`) | stretch, down, up | the game's textures are all powers of two (0 of 45,204 stock textures are not); other sizes are resampled |
| Mip maps / filter | on/off; box, triangle, lanczos | mip count and sizes follow the cooker's rules |
| sRGB | on/off | off for data textures |
| Tint (`tint`) | R G B, 0-4 | **multiplied into the pixels at build time**. The stock parent materials cannot take a tint without a static permutation, which needs cooked shaders. |

### Material

A **MaterialInstanceConstant** feeding one texture to a stock parent. `unlit` (`EngineMaterials.EmissiveTexturedMaterial`, parameter `Texture`): full-bright, independent of level lights, the safe choice. `lit` (`Base_Materials.StaticMeshes.StaticLit.SM_Opaque_Lit`, parameter `DiffuseMap`): **a hypothesis** (the default static permutation is assumed; needs lights). Use a stock material instead by writing its path in a mesh slot, e.g. `JordansGameplay_Assets.Materials.Magic_ForgeStone_Mat`.

### Mesh

| Option | Notes |
|---|---|
| Axes | `ue` (already Z up), `z-up` (Blender-style), `y-up` (Maya/Unity-style), or custom like `-z,x,y` (UE x/y/z taken from these OBJ axes). Winding is corrected automatically (UE front faces are the reverse of OBJ). |
| Scale | one number or `sx,sy,sz`; 1 unit is about 1 cm, a hero is roughly 180 units tall. Warnings appear for meshes over 20,000 or under 4 units. |
| Flip V | default on (OBJ V runs up, UE V runs down) |
| Split by | material (`usemtl`), group (`g`/`o`) or one slot. Each slot becomes one mesh element with its own material. |
| Collision | none, box, convex hull. **`box` is written as a convex hull of the 8 bounding-box corners**: a raw `KBoxElem` made the mesh invisible and non-colliding in the real game (garbage component bounds). `hull` and the hull-box stop the hero about 75 units before the face |
| Smoothing angle | used when the OBJ has no normals |
| UV precision | auto (half where it fits), half, full; up to 4 UV sets are kept as the OBJ provides (the importer reads one `vt` set) |
| Lightmap size | `LightMapResolution`; 0 = leave the engine default |
| Slot -> material | per OBJ material slot: a **project material name**, or a **stock path** `Package.Group.Material`. Empty = a project material with the slot's name (or the material that uses a texture with that name), else `EngineMaterials.DefaultMaterial` (plain grey). |

Limits: 65,535 vertices per mesh (16-bit index buffer; more is refused), one LOD (an LOD chain is not generated), vertex colours supported through `v x y z r g b`.

## Project format

`data/assets-projects/<Name>/project.json` plus `src/` (the uploaded files):

```json
{ "version": 1, "name": "MyProps",
  "textures":  [{ "name": "Brick", "file": "brick.png", "kind": "color", "format": "auto", "maxSize": 2048, "npot": "stretch", "mips": true, "mipFilter": "box", "srgb": true, "tint": [1,1,1] }],
  "materials": [{ "name": "Brick_Mat", "texture": "Brick", "parent": "unlit" }],
  "meshes":    [{ "name": "Crate", "file": "crate.obj", "axes": "z-up", "scale": 2, "flipV": true, "by": "material",
                  "collision": "box", "normalAngle": 60, "uv": "auto", "lightMapResolution": 0,
                  "materials": { "Wood": "Brick_Mat", "Metal": "JordansGameplay_Assets.Materials.Magic_ForgeStone_Mat" } }] }
```

Names (textures, materials, meshes share one namespace, case-insensitive): a letter first, then letters, digits, `_`; up to 40. Project names: up to 32, not a Windows device name. The package is `FG_Assets_<Name>`; objects are reachable as `FG_Assets_<Name>.<Object>`.

## Use in levels (kit pieces from imported assets)

A level (`docs/maps-schema.md`) lists the projects it needs and places their meshes as props:

```json
{ "assets": ["MyProps"],
  "props": [ { "mesh": "FG_Assets_MyProps.Crate", "pos": [200, 300], "scale": 1, "yaw": 45 },
             { "mesh": "cube", "pos": [0, 0], "material": "FG_Assets_MyProps.Brick_Mat" } ] }
```

* `assets` is optional: a prop whose `mesh` or `material` is named `FG_Assets_<Project>.<Object>` pulls the project in by itself.
* Building the map **embeds** the project (its textures, materials, meshes) in the map package, below a package export `FG_Assets_<Project>`. The map validator and `pack.verifyPackage` check the result. Stock exports stay byte-identical.
* A prop's `material` may be a project material (a MIC). `lighting: unlit` maps keep project materials as they are.
* The level editor offers every built mesh under **custom** props (from `data/assets-index.json`, rewritten after each build).
* Build with the level editor (it hands the tool's `data\assets-projects` folder to the generator), or `node tools/mapgen-cli.js build level.json --out <dir> --assets-dir <data\assets-projects>` (default folder: `data\assets-projects`, or `DD_ASSETS_DIR`). The project must exist and pass its checks, otherwise the build stops with a message that names it.
* Collision: the mesh carries its own box/hull. If the game ignores it (test A1), the fallback is the proven trick of a hidden scaled `cube` alias prop next to the visual prop (`collide: true` on the cube, `collide: false` on the visual).

## Installing into the game

**Install is off by default.** A loose package in `UDKGame\CookedPCConsole` that no map imports has never been loaded (A2 below); the only proven way in is embedding in a map, which the level editor's own Install handles. With the experimental setting on, the Assets page's **Install** copies a built `FG_*.upk` to `UDKGame\CookedPCConsole` and:

* refuses while the game runs (a file is only found when it exists at game start),
* never replaces a file it did not install (stock names are safe),
* backs up its own previous copy (newest 3 kept) and records a manifest with checksums,
* **Remove** only deletes what the manifest lists and refuses a file that changed after install.

Manual steps (always possible): close the game, copy the `.upk` into `<game>\UDKGame\CookedPCConsole`, start the game; delete the file to remove it. `UDKGame\CookedMods` is not used: it was never verified as a load path.

## Custom items (hook, not finished)

What exists: every build writes the object paths (`FG_Assets_<Project>.<Object>`) in `data/assets-out/<package>.report.json` and `data/assets-index.json`; the naming contract is stable. What is missing for items: weapons and accessories use **SkeletalMesh** (1-bone meshes: 324 of 742 stock skeletal meshes), not StaticMesh. A custom weapon from an OBJ is a 1-bone SkeletalMesh with every vertex on bone 0 (feasibility and layout in `research/assets/03-skeletal-sound.md`, estimate 4-6 days, not built). The recommended first item route replaces the payload of a stock mesh/texture (`Startup_INT`, test A3/A4) so existing items look new without save changes. Runtime Lua can only point an item at a stock template (`obj:set("EquipmentWeaponTemplate", ...)`, test A8) until packages can be loaded at runtime (A7). The texture/material half of an item (icon, colour) can use these MICs as soon as A1/A2 pass.

## Skeletal meshes and sound

Not part of the page. Findings (`research/assets/03-skeletal-sound.md`): SoundNodeWave has one layout in all 1,375 stock waves (Ogg Vorbis inline, `RawPCMDataSize = lastGranule x channels x 2`), so a `.ogg` importer needs no encoder (a WAV importer needs a Vorbis encoder, none exists on this PC); a SoundCue is props only. SkeletalMesh: RefSkeleton and the GPU-skin vertex buffer are decoded, the LOD record tail and KDOP block are not. Animation import is the largest piece. Moving any export that has bulk data needs the offset fix-up the writers here do (the generic patcher does not).

## When something goes wrong

| Message | Meaning / fix |
|---|---|
| "not a PNG" / "a PNG this tool cannot read" | convert to PNG (all colour types, depths and interlacing are accepted; other formats are not) |
| "not a text OBJ file" | FBX/GLB/Blend files are not read; export as Wavefront OBJ |
| "the OBJ has no faces" | only `v` lines: export with faces / polygons |
| "more than 65535 vertices" | split the model or reduce it; the game's index buffers are 16-bit |
| "Two objects are called ..." | texture, material and mesh names share a namespace (case-insensitive) |
| mesh looks red in the preview | winding or axes are wrong: try `z-up` / `y-up`, or a negative scale on one axis |
| "slot ... has no material" | the slot falls back to the grey default; map it (right panel) |
| "Close Dungeon Defenders first" | Install / Remove only while the game is closed |
| build stopped after 4 minutes | reduce texture sizes (a 4096 texture with all mips takes several seconds) |

## Tests

`node tests/assets-import-tests.js <work dir outside the game> [--quick]` (about 175 checks): project validation messages, package building (objects, material slots, DXT quality, tint, options, repeatability), **real-derived** inputs (a stock mesh exported to OBJ and imported again keeps the same triangles with the same winding; a stock DXT texture exported to PNG and imported again is within 38 dB of the stock pixels), map embedding (validator, byte-identical stock exports, determinism, friendly errors, CLI), command line, the software renderer (handedness, winding, textures), page file consistency, the API and install policy on scratch folders, and a real `server.js` (skipped by `--quick`, it copies `Startup_INT.upk`). `tests/mapgen-tests.js` and `tests/leveledit-tests.js` stay green with the asset extension. What no test can show: that the game loads or renders anything.

## In-game test kit (for the game worker)

Ready-made inputs (rebuild with the commands; the output is repeatable): `D:\ddassets\kit\`

* `projects\AssetDemo` (project: a 256x256 checker with an orientation mark, a 64x64 half-transparent "glass", two unlit MICs, `Cube` box collision, `CubeHull` convex hull + glass, `Tower` hull with a stock wood roof slot),
* `FG_AssetDemo.level.json` (the tiny arena with 4 asset props and one stock `cube` control),
* `map\FG_AssetDemo.upk` (the map with the assets embedded, validator OK, md5 `fa1d34de5c05d9e120cb1bfed9e27a81` for guid `6173736574646d6f6173736574646d6f`), `standalone\FG_Assets_AssetDemo.upk` (the same objects in a loose package, seed `kit`).

```
node tools\asset-cli.js pack demo --assets-dir D:\ddassets\kit\projects --level D:\ddassets\kit\FG_AssetDemo.level.json
node tools\asset-cli.js pack build AssetDemo --assets-dir D:\ddassets\kit\projects --out D:\ddassets\kit\standalone --seed kit
node tools\mapgen-cli.js build D:\ddassets\kit\FG_AssetDemo.level.json --out D:\ddassets\kit\map --assets-dir D:\ddassets\kit\projects
```

Follow `research/assets/04-ingame-test-plan.md` for the method (files in place before the game starts, back up, control screenshots, cleanup). The rungs that matter for this page, with what each answers:

| Id | Do | Pass | Learn / next |
|---|---|---|---|
| **A0** | stock `map CAMPFF waves=3` loads | baseline | environment sane |
| **A1** | copy `map\FG_AssetDemo.upk` to `CookedPCConsole` **before** starting the game, load `map FG_AssetDemo 0 as=CAMPFF waves=3` | loads without a crash; `forge.find("FG_Assets_AssetDemo.Cube")` is a StaticMesh; the checker cube is visible **with the white square in the top-left of its faces and the black bar on top** (U/V orientation), the glass cube is see-through-tinted, the tower shows the checker on its walls and a wood roof; the hero is stopped by the box cube and the hull cube; the stock `cube` control still behaves; 5-minute soak; then `map CAMPFF` still loads | **fail with a stock-material-only prop working** -> texture/MIC at fault: try (1) a map with a stock-material prop only (isolates the mesh), (2) `NeverStream`/1-mip/`PF_A8R8G8B8` variants (`format` option), (3) the lit parent is not involved in this kit. **fail on every prop** -> StaticMesh layout/`NetIndex` hypothesis: change `netIndex` to sequential in `embedProject`, check the crash report. **collision ignored** -> the hidden-cube fallback |
| **A1b** | rebuild with textures 64 / 256 / 1024, with and without mips, `PF_DXT1`/`PF_DXT5`/`PF_A8R8G8B8` | each visible, no black mip transition | decide the safe default format |
| **A1c** | same level with `lighting: dynamic` and the `lit` parent for one MIC | lit surface (or black) | settles the `lit` hypothesis; otherwise keep `unlit` |
| **A2** | put `standalone\FG_Assets_AssetDemo.upk` in `CookedPCConsole` at game start, plus a map whose prop imports `FG_Assets_AssetDemo.Cube` | prop visible | decides whether loose packages and the Install button are usable; if it fails, document and keep Install off; fallbacks F1 (CookedMods) and F3 (inside `Startup_INT`) in the research plan |

Record for each rung: file names and md5, console commands, bridge values, screenshot names, pass/fail, crash report path (`ForgeMods\crash-*.txt`). After the series delete every `FG_*` test file; `CookedMods` stays empty; verify the `Startup_INT.upk` md5.
