# 01 - StaticMesh: native layout, serializer, OBJ importer (Dungeon Defenders, UE3, package v679)

Date: 2026-12-15. Code: `server/assetgen/staticmesh.js` (layout, generation, validator), `obj.js`, `collision.js`, `meshpkg.js` (package writer + independent
validator), `meshdemo.js`, `meshcli.js` (behind `tools/asset-cli.js mesh ...`), tests `tests/assetgen-mesh-tests.js` (111 checks). Nothing here touched the game folder
(stock packages are only read; outputs went to `D:\ddassets\mesh`); the game was NOT started. Tags: **[E]** measured on stock data / run offline, **[I]** inferred, **[H]** hypothesis, not proven.

## 0. Result in one paragraph
The native `StaticMesh` data is fully decoded for every mesh in the game: **29,801 StaticMesh exports in 190 packages parse and re-serialize BYTE IDENTICAL [E]**
(`mesh verify`; includes 4-LOD meshes, 4 UV sets, full precision UVs, vertex colours, 9 elements). An OBJ importer builds new meshes (welded vertices, tangent basis, smooth/flat
normals, elements per material, kDOP tree, bounds), writes them as a standalone package with the writer that already produced playable maps, and the result re-parses and passes a
structural validator that was calibrated on the stock data (accepts 740 of the 757 Startup_INT meshes; the other 17 are stock oddities listed in 6). **What is not proven: that the
game draws / collides with a generated mesh.** The in-game ladder is in section 9.

## 1. Where the bytes are [E]
A `StaticMesh` export = `i32 NetIndex` (4 byte head) + tagged properties + native tail.
Properties seen on stock meshes (757 in Startup_INT): `LightMapCoordinateIndex`, `LightMapResolution` (nearly all), `BodySetup` (ObjectProperty -> `RB_BodySetup`, 30 of 757),
`UseSimpleRigidBodyCollision`, `UseSimpleBoxCollision`, `UseSimpleLineCollision` (a few); 23 meshes have none. `pkg.parseObj(ref)` returns `{head, props, tail}`; the tail is what
`staticmesh.parse()` consumes. The tail ends exactly at the export size (no padding).

## 2. Native layout (UStaticMesh::Serialize) [E]
All little endian. `bulkArr` = `i32 elementSize, i32 count, count*elementSize bytes` (UE3 "bulk array"; the size is stored so a reader can skip it).

| field | bytes | notes |
|---|---|---|
| Bounds | 28 | FBoxSphereBounds: Origin f32[3], BoxExtent f32[3], SphereRadius f32. **Origin/extent = vertex min/max centre/half size; radius = max distance of any vertex from the centre**: true for all 757 Startup meshes |
| BodySetup | 4 | object ref (export index), the same value as the `BodySetup` property; 0 when none |
| kDOP nodes | bulkArr, es 32 | node = f32 min[3], f32 max[3], i32 bIsLeaf, then u16 a, u16 b: leaf -> (numTris, startIndex), inner -> (leftNode, rightNode). 3 slabs only (axis aligned box tree) |
| kDOP triangles | bulkArr, es 8 | u16 v0, v1, v2, materialIndex (= element index, 285,516 of 285,516 checked). Same triangles and same winding as the render data (the 17 odd meshes omit degenerate ones). Vertex indices refer to LOD 0 |
| InternalVersion | 4 | 18 in every mesh |
| LOD count | 4 | 1 for 99%; 2 and 4 exist (CliffFace, CliffWall_New) |
| per LOD | | see below |
| tail | 48 | after the last LOD footer (the last LOD footer `i32 0` is included in these 48 bytes): `i32 0`, `i32 1`, 28 bytes of zeros/leftovers (sometimes non zero garbage, 4 of 8 ints vary [E], meaning unknown, written as 0), **16 byte lighting GUID**. `staticmesh.parse` keeps this as `tail` (48 bytes incl. the 4 byte LOD footer); every mesh in the game has exactly 48 |

Per LOD (`FStaticMeshRenderData`):

| field | notes |
|---|---|
| RawTriangles bulk data header | 16 bytes: `flags, elementCount, sizeOnDisk, offsetInFile`. **Always flags 0, count 0, size 0 in the cooked game** (the editor-only raw triangles are stripped). `offsetInFile` is NOT 0: it is the **absolute offset in the (uncompressed) package file of the byte right after this field** (verified: `field value - (absolute field position) == 4` for every mesh). When an export moves, this value must be rewritten: `meshpkg.makeMeshPackage` patches it after the package layout is known, `validatePackage` checks it |
| Elements | `i32 count`, then each: `i32 Material (object ref), bEnableCollision, OldEnableCollision, bEnableShadowCasting (1,1,1 on 821 of 826 elements), FirstIndex, NumTriangles, MinVertexIndex, MaxVertexIndex, MaterialIndex (= element index, always), i32 fragmentCount, fragmentCount x {BaseIndex, NumPrimitives}` then **one extra byte** (0 on all 826). Every element has exactly one fragment equal to `{FirstIndex, NumTriangles}`. Elements tile the index buffer in order |
| Position buffer | `i32 stride (12), i32 numVertices, bulkArr(12, n)` of f32 x,y,z |
| Vertex buffer | `i32 numUVs, i32 stride, i32 numVertices, i32 bUseFullPrecisionUVs, bulkArr(stride, n)`. Vertex = `TangentX` (4 bytes), `TangentZ` (4 bytes), then `numUVs` UV pairs: 2 x f16 (stride 8+4n) or 2 x f32 (stride 8+8n; used when UVs tile far, e.g. > 4) |
| Colour buffer | `i32 stride, i32 numVertices` (both 0 when absent), only if numVertices > 0: `bulkArr(4, n)` of FColor stored B,G,R,A |
| two more empty arrays | `bulkArr(4, 0)` twice (always empty here; unknown purpose, probably the shadow extrusion/adjacency streams) |
| NumVertices | `i32` again |
| Index buffer | `bulkArr(2, count)` 16 bit indices, **max 65535 vertices per LOD** |
| Wireframe indices | `bulkArr(2, 0)` always empty in cooked data |
| Edges | `bulkArr(16, 0)` always empty (FMeshEdge, shadow volumes; the game uses lightmaps / dynamic shadow maps) |
| LOD footer | `i32 0` (4 bytes) |

Packed tangent basis [E, 150 meshes, 25k triangles]: `byte = trunc(v*127.5 + 127.5)`, so 0 -> 127 and +-1 -> 255 / 0. `TangentX` = unit direction of increasing U (equals dP/du in 98% of
triangles), w = 127. `TangentZ` = vertex normal, **w = 255 when `cross(N, TangentX)` has the same sign as dP/dv, else 0** (UE: TangentY = cross(Z, X) * w; agrees in 99.3%).
**Winding [E]**: for the UE front face, `cross(e1, e2)` points AGAINST the vertex normal (99.8% of 26,080 triangles) - the reverse of OBJ's counter clockwise convention; the importer swaps two corners of every triangle (unless the axis map mirrors the model).
V runs downwards in UE (OBJ v=1 is the top), so the importer uses `V = 1 - v` (option `--flip-v 0` disables).

kDOP tree [E]: breadth first, children allocated pairwise, leaves hold 1-5 triangles (4 triangles is the most common, then 3 and 5). The generator splits at the median of triangle
centres along the longest axis until a node has <= 5 triangles. Limits: node count and triangle start index are u16, so one mesh is limited to 65,535 triangles in the kDOP (the vertex limit bites first).

Not decoded because they are constant in every shipped mesh: stripped `RawTriangles` payload, wireframe/edge/adjacency data, the 28 mostly-zero bytes in the tail.

## 3. Parse / serialize round trip [E]
`staticmesh.parse(tail) -> model` and `build(model) -> tail`. `model` keeps every number plus the untouched byte blobs (vertex data stays packed), so `build(parse(x)) === x`.
Measured by `tools/asset-cli.js mesh verify <pkg>` and `tests/assetgen-mesh-tests.js`:

* all 190 loose packages of `CookedPCConsole` (the localized Startup_* copies excluded): **29,801 meshes, 0 mismatches, 0 parse errors** (one-off run, not in the test suite - about 7 minutes);
* in the test suite: Startup_INT (757) + DD_Lev_02, biglobby, DD_CityInTheCliffs_ReDesign, DD_Christmas, AquaGauntletGeo_EG, ArcaneLibrary_Gameplay, DD_Akatiti = **1,989 meshes, 21 distinct layout variants** (1-4 LODs, 1-4 UV sets, half and full UVs, with/without vertex colours, 1-9+ elements).

The only heuristic is finding the start of LOD n+1 in multi LOD meshes (try offsets 0..128 until a plausible LOD parses); the footer is in fact always 4 bytes (`00 00 00 00`), seen on LODs 0-2 of CliffWall_New.

## 4. Generation pipeline (OBJ -> package)
`obj.parseObj` -> `obj.toMeshData` (axes, scale, flip V, winding, sections) -> `staticmesh.fromMeshData` (normals, weld, tangents, elements, kDOP, bounds) -> `meshpkg.makeMeshPackage` (imports, exports, body setup, offset patch) -> `meshpkg.validatePackage`.

* **OBJ**: `v` (also `v x y z r g b` colours), `vt`, `vn`, `f` with `v`, `v/t`, `v//n`, `v/t/n`, negative indices, polygons (fan triangulated), `g/o`, `usemtl`, `s`. `--by material|group|single` selects what becomes an element (one material slot each).
* **Axes**: `ue` (default, identity), `y-up` (right handed Y up -> (-z, x, y)), `z-up` (right handed Z up e.g. Blender -> (y, x, z)), or three comma separated axes like `-z,x,y`. `--scale s` or `sx,sy,sz`. The tool flips winding itself and detects mirroring maps (negative determinant keeps the winding).
  The UE unit is about 1 cm (a hero is ~180 uu, the stock cube mesh is 256 uu wide).
* **Normals**: `vn` from the file when every corner has one; else generated: area weighted average over faces sharing the position and within `--normal-angle` degrees (default 60; 0 = flat); OBJ smoothing groups `s` are honoured.
* **Vertices** are welded on (position, normal, uv, colour) to 1e-4 / 1e-3 / 1e-5 precision. > 65,535 welded vertices -> clear error (split the model).
* **Tangents** per the convention in section 2 (area weighted, Gram-Schmidt against the normal, sign from dP/dv). A vertex without UV area gets an arbitrary perpendicular tangent (no NaN).
* **UVs**: one set from the OBJ; half precision unless a UV exceeds 4 (then full), override with `--uv half|full`. A second set (lightmap) is supported by the data model (`corner.uv2`) but OBJ has no way to carry it; not exposed.
* **Elements**: one per section in file order; `Material` = import ref of the slot's material. Slot -> material: `--material Slot=Package.Group.Material` (class `Material`) or `Slot=MaterialInstanceConstant:Package.Group.Name`;
  unmapped slots use `EngineMaterials.DefaultMaterial`; a slot name that already contains a dot is used as a path. Custom textures/MICs from the texture generator can be referenced the same way (they are just imports of another new package).
* **Package**: `pkgnew.newPackage` (125 byte header, empty tables) + `Pkg.serialize()` (append strategy). Exports: `<Pkg>` (Package), `<Pkg>.<Mesh>` (StaticMesh, flags 0x0007000400000000, outer = the package root, class import `Engine.StaticMesh`),
  `<Pkg>.<Mesh>.RB_BodySetup_0` when collision is requested. NetIndex values are 0,1,2..., `generations[0].netObjs` = count. `--seed` makes GUIDs deterministic (byte identical output for identical input).
* Real mesh -> `mesh export-obj` -> `mesh import` keeps vertex count, index count and bounds (tested on `Xmas_Accessories.xmas_beard_sm`).

## 5. Collision (RB_BodySetup) [E decoded, H accepted by the game]
Stock static mesh body setups are tiny: `PreCachedPhysDataVersion = 90030802` and a 4 byte zero tail (`CachedPhysData` count 0). There is NO cooked PhysX data in those; the convex/box shapes are stored as plain
properties in `AggGeom` (`KAggregateGeom` struct), so they can be generated offline:

* `box` (`KBoxElem`, 211 stock body setups use BoxElems): `TM` (Matrix struct, 16 floats row major, translation in row 3), `X, Y, Z` (**full** lengths), `bNoRBCollision=false`, `bPerPolyShape=false`. The importer writes one box around the mesh bounds.
* `hull` (`KConvexElem`): `VertexData` (hull vertices), `PermutedVertexData` (FPlane array: the vertices in groups of 4, padded with the group's first vertex, slot order (3,0,1,2), one plane each for the xs, ys, zs of a group - **reproduced exactly on every stock convex element** by the test), `FaceTriData` (int triples; winding is the reverse of the outward CCW hull),
  `EdgeDirections` and `FaceNormalDirections` (unit directions, unique up to sign), `FacePlaneData` (FPlane stored as `[distance, nx, ny, nz]`, outward normal, `n.v <= distance` for all vertices - checked on all stock elements), `ElemBox` (FBox min,max,IsValid=1 = vertex bounds). Hull = incremental 3D hull of the mesh vertices; point sets over 250 are reduced to extreme points (PhysX 2.8 limit 256 vertices).
* **In-game result (64-bit, `05-ingame-results.md`): the raw `KBoxElem` above is NOT usable** - meshes with it were invisible and did not collide (component bounds garbage). The generator's `box` now writes a convex hull of the 8 corners (works: hero stopped at the faces); the raw layout is kept as the internal shape `boxelem`. `hull` and `none` worked as described.
* `none`: no body setup; the kDOP tree still gives line-trace collision [I]. The proven in-game approach so far (map generator) is a stock `CollisionCube` scaled per actor; that still works next to a custom visual mesh.
* Not known / not proven: whether the game cooks a new hull at load (every stock element carries no cooked data, so it must), exact edge/normal direction sign convention (arbitrary here), merge tolerance for coplanar triangles.

## 6. Validator (`staticmesh.validate`, `meshpkg.validatePackage`)
Checks: buffer sizes vs counts/strides, UV stride vs set count/precision, element ranges tile the index buffer, min/max vertex per element, index < vertex count, fragments, kDOP tree (children inside parent, every leaf triangle inside its leaf, leaves cover every triangle exactly once, triangle count = render triangle count),
bounds = vertex bounds, BodySetup ref resolves to an `RB_BodySetup`, bulk offsets, material refs resolve to Material* imports/exports, no overlapping exports, native data re-serializes identically.
**17 of 757 stock Startup meshes fail it** (e.g. `Crystal_Weapon_Media.Monk.CrystalSpear_SM`, `Shaman.Towers.PoisondartFrog.*`): their kDOP skips degenerate triangles or is empty (collision disabled). These are legal stock data; the generator never produces them.
The older heuristic reader `server/assets.js` (`static_`) independently reads the generated packages (same vertex and triangle counts) - a second, unrelated parser agreeing.

## 7. Files and commands
```
node tools/asset-cli.js mesh info   <pkg|name> [filter]
node tools/asset-cli.js mesh verify <pkg|name>                          # byte identical round trip of every StaticMesh
node tools/asset-cli.js mesh export-obj <pkg|name> <Mesh.Path> --out f.obj
node tools/asset-cli.js mesh import <in.obj> --out <dir> [--name N] [--package FG_Mesh_N] [--axes y-up] [--scale 2] [--collision none|box|hull]
                                    [--material Slot=Pkg.Group.Mat] [--by material|group|single] [--normal-angle 60] [--uv auto|half|full] [--seed s]
node tools/asset-cli.js mesh check  <generated.upk>
node tools/asset-cli.js mesh demo   --out <dir>                         # cube + two material tower, collision none/box/hull (6 packages + OBJ)
```
Demo outputs of this session: `D:\ddassets\mesh\FG_Demo_{Cube,Tower}_{none,box,hull}.upk` (2-6 KB each; the tower is 88 vertices / 42 triangles / 2 elements, 320 x 320 x 760 uu), OBJ sources in `research/assets/mesh-samples/`.
The cube's package path is `FG_Demo_Cube_box.Cube`; to place it in a map the map's `StaticMeshComponent.StaticMesh` must be an import `FG_Demo_Cube_box` (Package, outer 0) -> `Cube` (StaticMesh, package Engine).

## 8. Proven offline vs hypothesised
Proven offline (tests): byte identical parse/serialize of 29,801 stock meshes; bounds, winding, tangent and kDOP conventions measured on stock data and reproduced by the generator; generated packages re-parse in `Pkg`, in `upk.Package` and in the older `assets.js` reader; offsets, refs, determinism, error handling, CLI, no write into the game folder.
Hypothesised: (1) the engine accepts our `NetIndex` numbering (stock values are unrelated big numbers; `-1` would also be plausible) and package flags `0x208a0009` (copied from stock content packages); (2) an empty `Edges`/wireframe is fine (true for all stock meshes); (3) the 28 unknown tail bytes can be zero;
(4) the kDOP tree built by median split is accepted (same node format and leaf bound as stock, but never traversed by the real engine); (5) imports of materials from other packages resolve at load; (6) generated `hull`/`box` shapes are accepted by PhysX; (7) lightmap-less meshes render correctly with the dynamic lighting that the map generator already uses (stock meshes carry `LightMapResolution` 32-ish and lightmap UVs in set 1; our meshes have a single UV set and no lightmap data, which the map generator's `LODData = 0` tail handles for the *component*).
Not covered: SkeletalMesh (see 03), LOD generation (single LOD only), multiple UV sets from OBJ, per element collision flags, `UseSimpleRigidBodyCollision` style properties, instancing, Kismet references.

## 9. In-game test plan (for the game worker; the game must be closed between steps, a package copied while the game runs is not found - see newmaps/05 item 6)
Outputs are in `D:\ddassets\mesh` (never in the game folder until the test). Maps come from `tools/mapgen-cli.js build` with a prop whose mesh is imported from our package (the map generator needs a prop mechanism for foreign meshes - see "Integration" below).
| step | what | expected | if it fails |
|---|---|---|---|
| M0 | copy `FG_Demo_Cube_none.upk` into `CookedPCConsole` and start the game to the main menu with the loader log open | game starts, no crash, package ignored (nothing references it) | package header problem: read the log line; try `PKG_FLAGS` of a stock content package; check names/imports count |
| M1 | a generated map (stage 4 arena) with ONE extra StaticMeshActor whose `StaticMesh` imports `FG_Demo_Cube_none.Cube` (material default) | map loads; cube visible next to the hero (default material may be black/white under the dynamic lights: use the lit `LeaderboardStone_Mat`) | black = lighting channels / material; invisible = bounds or kDOP; crash on load = NetIndex/native layout -> try `NetIndex -1`, then zero `tail` ints |
| M2 | same with `FG_Demo_Tower_none` (2 materials) | both slots drawn with their own material | wrong material on a slot -> element order |
| M3 | `FG_Demo_Cube_box`: push the hero into it | hero stops at the box faces (like the CollisionCube test G4) | passes through = body setup ignored; keep using the stock cube as collision |
| M4 | `FG_Demo_Tower_hull`: push the hero into it and a projectile at it | stops at the hull; crash = PhysX rejected the hull (try fewer vertices / drop `PermutedVertexData`?) | fall back to `box` |
| M5 | OBJ round trip: export a stock mesh with `mesh export-obj`, re-import with its own materials (`--material Slot=MaterialInstanceConstant:Pkg.Mic`), place next to the original | looks identical (lighting aside) | tangent/UV/winding conventions are wrong -> compare screenshots; a mirrored or inside-out mesh means the winding rule |
| M6 | 64-bit repeat of M2 | same | |
Log each result in a table like newmaps/05. Remove every copied package afterwards and check `CookedPCConsole` has no `FG_*` file.

Integration notes: a custom mesh is referenced by the map the same way as stock meshes (`mapgen.resolveMesh` -> `ensureChain` import); `MESH_ALIAS`/`importResident` only need a new "foreign package" form (`Package` import with outer 0 then the mesh). The new package must exist at game start (not added while the game runs).
