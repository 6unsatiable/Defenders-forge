# Custom assets in the real game: results (64-bit, 2026-12-15)

Method: `research/assets/04-ingame-test-plan.md`. 64-bit game only (`Binaries\Win64`), loader with the bridge, mods as shipped. Map packages were copied into `UDKGame\CookedPCConsole`
BEFORE the game started and deleted afterwards (the folder was compared with a listing taken before: no file of mine is left). Levels were loaded with `map <file> 0 as=CAMPFF waves=3`
(`maps.lua`, the generated map's own file name). Screenshots are in `research/assets/ingame/`. 32-bit was not used (another worker owned it), so every row below is **64-bit only**.

Kit 1 = `D:\ddassets\kit` (the kit of `docs/custom-assets.md`: map `FG_AssetDemo.upk`, md5 `fa1d34de5c05d9e120cb1bfed9e27a81`, and the loose package `FG_Assets_AssetDemo.upk`, md5 `30945fcc5f81697196aba27f504f449e`).
Kit 2 = `research/assets/ingame/kit2-make.js` (writes a project `Cubes` with 8 cube variants + a stock-mesh round trip and the level JSON; built with `pack check` and `mapgen-cli.js build ... --assets-dir`), map `DD_FG_AssetDemo2.upk`.

## Results

| id | what | result | evidence |
|---|---|---|---|
| M0 | loose `FG_Assets_AssetDemo.upk` and the map in `CookedPCConsole` at game start, nothing references the loose package | **pass**: game started to the title screen, 46 mods loaded, no crash | `forge.log` |
| A1 / M1 | kit 1 map loads, `forge.find("FG_Assets_AssetDemo.Cube")` | **pass**: level "Asset Demo" loaded (the hero, 5 PlayerStarts, crystal), `forge.find` returned `StaticMesh'FG_Assets_AssetDemo.Cube'`, `.Tower`, `.CubeHull` and `MaterialInstanceConstant'...CheckerMat'`; 10 StaticMeshActors, the four asset props point at our meshes | bridge |
| M2 | two-material tower | **pass**: checker walls and the stock wood roof (`Magic_ForgeWood_Mat`) on their own slots (screenshot `tower-checker-wood-roof.png`) | screenshot |
| texture | checker 256x256 DXT1 + mips | **pass**: drawn with the white square / orientation marks where expected, no black mips; `Format=5 (DXT1) SizeX=256 MipTailBaseIdx=8` equals what the tool wrote (`texture info`: 9 mips) | bridge + screenshot |
| texture variants | `PF_A8R8G8B8` without mips (`CheckerRaw`), DXT1 without mips (`CheckerNoMip`), 64x64 DXT5 (`glass`) | **pass**: all drawn; read back `Format=2`, `5`, `7`, `MipTailBaseIdx=0/0/6` as written | bridge + screenshot `cubes-row.png` |
| materials | MIC over `EngineMaterials.EmissiveTexturedMaterial` (unlit) | **pass**: parent and `Texture` parameter resolved in the game for every cube | bridge |
| A1c lit parent | MIC over `Base_Materials.StaticMeshes.StaticLit.SM_Opaque_Lit` (`DiffuseMap`) | **loads and draws the checker** (no black, no crash); I could not tell by eye whether it reacts to the lights, so "lit" stays a hypothesis | bridge + screenshot |
| glass | PNG with alpha on the unlit parent | **opaque**: the half transparent texture drew as a solid cyan block (the parent is opaque; alpha is ignored). Translucency needs a translucent parent material; not available offline. Warning added to the pack checker | screenshot `cubes-glass-boards.png` |
| M3 / M4 collision `hull` | push the hero (velocity 1500) into the `hull` cube and the tower | **pass**: hero stopped at x = -731 against a face at -656 (cube) and at -486 for the tower (face about -412): about 75 units of PhysX contact offset in both | positions |
| collision `none` | same push | **pass (as designed)**: the hero walked through the cube | positions |
| **collision `box` (raw `KBoxElem`)** | same push + the component bounds | **FAIL, generator bug found and fixed**: both `Cube` actors (kit 1) and both `CubeBox`/`CubeGlassBox` (kit 2) were **invisible**, did not collide and their `StaticMeshComponent.Bounds` were garbage (`origin 0,80,80 ext 46161,15441,81` instead of `-576,-192,80 ext 81`). `none` and `hull` meshes in the same level were fine. So a body setup with `BoxElems` makes the component unusable in this build | bridge `Bounds` read of every actor |
| fix | `server/assetgen/meshpkg.js`: collision `box` is now written as a convex hull of the 8 bounding-box corners (same shape as `hull`); the raw layout stays as the internal shape `boxelem` for experiments | rebuilt kit 2: all 8 cubes have `ext 81,81,81` at the right place, drawn, and `CubeBox` / `CubeHullC` stop the hero at x = -255 (face -180); `CubeNone` is walked through | bridge + positions |
| M5 OBJ round trip | `mesh export-obj` of `JordansGameplay_Assets.Mesh.leaderboard`, re-imported as `LeaderCopy` (collision hull, stock slot material) next to the stock mesh (also found: the level schema dropped the prop field `importResident`, fixed in `server/mapgen/layout.js`) | **pass**: same bounds (`origin x,640,121 ext 22,148,124`), same wood material, same look (screenshot `cubes-glass-boards.png`: two identical boards) | bridge + screenshot |
| reload | custom map -> `map CAMPFF` -> custom map again | **pass**, no crash, no `crash-*.txt` | log |
| M6 | 64-bit | all of the above ran in 64-bit | |

Not run: A2 (a map that IMPORTS a loose package; the generator only embeds), A3 (in-place retexture in `Startup_INT`), A4 / A6b (SkeletalMesh), A5 (sound), A7, A8, the 5-minute soak, 32-bit passes, 1024+ textures, a normal map, a translucent material.

## What the game taught
1. **Raw `KBoxElem` collision is unusable**; a convex hull works. Use `box` (now a hull) or `hull`. The 8-corner hull stops the hero about 75 units before the face, like the 36-vertex tower hull.
2. The loader / game never complained about the generated StaticMesh native layout (`NetIndex -1`, kDOP, one LOD, 24 vertices) or the DXT / uncompressed textures; no change needed there.
3. Unlit MICs show the texture at full brightness under the level's black sky; the `lit` parent loads too.
4. A prop field the generator's schema does not copy is silently lost (`importResident`): fixed.
5. The camera of the hero cannot be steered by `Controller.Rotation`; the real mouse (`rel` moves) does it. `SetLocation` into a wall position silently fails: stay about 100 units inside the room.
