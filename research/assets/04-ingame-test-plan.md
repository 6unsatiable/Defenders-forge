# Research assets 4: in-game test plan for custom assets (for a later game worker)

Companion of `03-skeletal-sound.md` (formats, routes) and of the sibling notes for static mesh / texture / material. Nothing here has been run: the game was not launched by the author.
Follow the working method of `research/newmaps/05-ingame-results.md` (it worked: bridge `forge.all(...)`, screenshots, ladder with gates, everything removed afterwards).

## 0. Ground rules (learned the hard way, see 05)

* Test files must exist **before the game starts**. A file copied in while the game runs is not found (silent return to the menu). Overwriting a file the game already knows, while it is not the loaded level, works.
* Never call `forge.find` / `forge.all` helpers with an object path that may not exist: it crashed the loader (`DINPUT8.dll+0x1c34b`). Probe with a path that definitely exists first. Wrap nothing in `pcall` and expect it to help: it is an access violation.
* Start with the **32-bit** game (`Play with Live Editing.bat`), then one pass in 64-bit (`Play 64-bit with Mods.bat`) for the gates that passed.
* Back up before touching anything and restore after: `UDKGame\CookedPCConsole\Startup_INT.upk` (original md5 `fb261970935bef6ab62311bfde69bb4b`), `Binaries\Win32\DunDefHeroes.dun` and the Win64 one, `ForgeMods\data`, `forge.ini`.
  For `Startup_INT` use the tool's Apply/Restore (backup in `data\backup\`), then verify the md5 after Restore. Test files go into `CookedPCConsole` (and `UDKGame\CookedMods` for the fallback) and are deleted at the end;
  afterwards `CookedMods` must be empty and the folder must contain no `FA_*` file (prefix suggested for this series).
* One change per run. Record for each test: the exact files and md5, the console commands, bridge values, screenshot names, pass/fail, and the crash report path (`ForgeMods\crash-*.txt`) if any. Write the results to `research/assets/05-ingame-results.md`.
* Visual checks: take screenshots with the hero standing next to the object, camera level, same position every time; do a **control screenshot of the stock object first**. Use the bridge to read properties instead of trusting the picture alone.
* Sound: the agent cannot hear. Use (a) bridge reads, (b) a test tone of an unmistakable length (see A5) and ask the human to confirm, or record the game's audio through the `game-automation` / `showcase-video` tooling (WASAPI loopback) and compare the duration. A pass on audio without a human or a recording is only "loaded, did not crash".

## 1. Inputs the worker needs (from the asset CLI; names are placeholders until the siblings finish)

Produced offline, each listed with the offline test that already passed: `FA_Props.upk` (generated map with custom props, section A1), `FA_Standalone.upk` (a package with the same assets and no level, for A2), a patched `Startup_INT.upk` for A3-A5,
test OBJ (a unit cube and a tapered "sword" with the stock axis convention: blade along +X, hilt at the origin, ~150 units long), test PNG (a 64x64 colour-numbered checker with a visible orientation mark, a second 256x256), test OGG (a 0.5 s 1 kHz tone, mono 44100, and a 2.0 s two-tone stereo clip).

## 2. Ladder

| id | question | change | pass criteria | fallback if it fails |
|---|---|---|---|---|
| **A0** | baseline | none | stock `map CAMPFF waves=3` loads; hero spawns; controls: screenshots of `sword02`, an Orc, `FA` folder empty | fix environment first |
| **A1** | custom StaticMesh + Texture2D + MIC embedded in a generated map package | `FA_Props.upk` = generated tiny arena (mapgen) + a prop cube (OBJ) with a PNG-textured clone MIC + a second prop with only a stock material | `map FA_Props 0 as=CAMPFF` loads, no crash; `forge.find("FA_Props.<mesh>")` object exists and `:class()` = StaticMesh; the prop is visible and shows the checker texture right way up; a hero pushed into it stops (collision); 5-minute soak, then `map CAMPFF` still loads | (1) prop with a stock material only -> mesh format ok, texture/MIC at fault; (2) unlit variant (`lighting: unlit`, like L1 in 05) -> lighting vs material; (3) Texture2D with `ReplacementPrimitive`-free minimal props, 1 mip, no mip tail, `NeverStream`; (4) compare against a stock-texture-in-package round trip |
| **A1b** | texture detail | same map, textures 64, 256, 1024, with and without mips, non-power-of-two (must refuse offline) | each visible; mip transition does not show black; `texture:get("Format")` etc. equal what the tool wrote | stay with the sizes that pass; record them |
| **A2** | a standalone package imported by a map (`[U]`, the decisive loader question) | `FA_Standalone.upk` in `CookedPCConsole` (present at game start) + map `FA_Imp.upk` whose actor imports `FA_Standalone.Mesh` | prop visible, `forge.find("FA_Standalone.<mesh>")` finds it | **F1** put `FA_Standalone.upk` into `UDKGame\CookedMods\` and also as `FA_Standalone-1_Published.upk`; **F2** embed in the map (A1 pattern); **F3** keep the asset inside `Startup_INT` (A3 route). If all fail the standalone-package idea is closed; document it |
| **A3** | in-place retexture in `Startup_INT` (route 2): swap one Texture2D export payload | the tool replaces the payload of a texture used by exactly one visible thing (suggested: the texture named by `DunDefWeaponMICs.SK.Swords.sword02_MIC` colour/diffuse parameter, found with `asset-cli info`) with the test PNG | the Apply writes a file the game loads (loader banner, level loads); the equipped sword (`item` a `BroadswordStyle2` or give via the Items page) shows the new picture; icon in the inventory still draws; **Restore gives md5 `fb26...`** | (1) edit only the MIC `TextureParameterValues` ref to another *existing* texture first (no new bytes) -> proves the MIC path; (2) keep the moved export at the original size by padding (no move); (3) the bulk offset fields: rebuild with them zeroed / correct and compare |
| **A3b** | clone MIC with a swapped texture (static permutation `[I]`) | clone of `sword02_MIC` with only the texture parameter changed, placed in a map package, applied to a prop with `SetMaterial` or as a StaticMeshActor material | renders with the new texture, not black/white checker | try a clone with identical LightingGuid; try `weaponColorized_MAT` parent directly; stay with in-place MIC edit |
| **A4** | custom weapon geometry (1-bone SkeletalMesh from OBJ) replaces `sword02_SK` in `Startup_INT` | payload replaced by the generated mesh (keeping the stock sockets, bounds from the OBJ) | equip the sword: mesh visible in the hand with the blade pointing forward, scale 1.3 as stock; swing animation plays (the animation is the hero's); no crash on level reload; icon unchanged | (1) replace with a **byte-identical re-serialization of the stock mesh** first (proves the serializer); (2) same geometry with all section/LOD values copied from stock; (3) change RotOrigin / Origin if the orientation is off; (4) shrink vertex count below 8k; (5) one section only |
| **A4b** | same mesh as a **new** exported object in a map package, shown by a lua set of the weapon component's SkeletalMesh | needs `FA_*.upk` with the mesh, level loaded | `forge.find` finds it; `weaponComp:set("SkeletalMesh", obj)` changes the look | route 2 stays the answer |
| **A5** | custom sound via in-place replacement of a stock wave | replace the payload of one rarely used `SoundNodeWave` that is used by one cue (find with `asset-cli info <cue>`), e.g. an enemy hurt sound (`SFXEnemies.Orc_hurt1_Cue` chain) with the 0.5 s tone | game loads; wave `:get("Duration")` is 0.5 and `NumChannels` 1; spawn an Orc and damage it: the tone is heard (human or recording); stock sound of other cues unaffected | (1) replace by a *stock-identical* re-serialization of the wave first; (2) re-encode the tone with another tool (Audacity vs ffmpeg) to rule out encoder setup differences; (3) match the stock rate (44100) and mono; (4) check the stock cue still has `Duration` that can truncate nothing (it does not) |
| **A5b** | new wave + cue inside a map package, played from an `AmbientSound` or lua `PlaySound` | `FA_Props.upk` extended | the cue plays (loop for the ambient one), audible; wave `Duration` equals the file | in-place replacement (A5) |
| **A6** | enemy retexture by `DifficultyMaterials` | A1-style map with a clone MIC (skeletal-flagged parent) in the package; after the level loads lua sets `DifficultyMaterials[i]` of the spawned Orc (or `SetMaterial(0, mic)` on its mesh component) | spawned Orc shows the new texture; animations unaffected | in-place MIC edit in `Startup_INT` (A3 pattern) |
| **A6b** | reskin: mesh on the stock skeleton replaces an enemy mesh in `Startup_INT` | generated mesh skinned to `OrcBruiser_SK`'s bones | spawn; it animates (walk/attack/die) with correct bone motion; no stretched vertices | start with a **rigid** weighting (every vertex on the nearest bone, weight 1.0) to isolate format from weight quality |
| **A7** | runtime package loading from lua (`[U]`, only if A2 failed) | call the engine's loader from lua: first probe with a *known existing* object path and `forge.call(<any object>, "DynamicLoadObject", "<path>", <class object>, true)` | returns an object or nil without a crash | stop: needs a native `forge.loadpackage` in the loader (proxy.cpp), outside this series |
| **A8** | runtime item look: `obj:set("EquipmentWeaponTemplate", <another stock weapon template>)` on a `customitems` item | `customitems.lua` entry with `base = BroadswordStyle2` then a set of the template | equipped weapon mesh changes to the other weapon; item saved and reloaded keeps the stock look (expected, document) | use route 2 for a persistent look |
| **A9** | 64-bit pass | repeat A1, A3, A4, A5 | same results | document differences |

Order of value: A0 -> A1 -> A3 -> A5 -> A4 -> A2 -> A6 -> A6b -> A8/A9 -> A7. A1 and A3 decide whether the whole pipeline lives in maps, in Startup, or both.

## 3. Measurement recipes

* Level load: console `map FA_Props 0 as=CAMPFF` (maps.lua). The file name has no extension; `LoadLevel("FA_Props.udk")` finds `FA_Props.upk`. Wait for the hero, then take the control and test screenshots.
* Existence: `forge.find("<ExactExportPath>")` only after the level is up and only for paths the generator printed (`asset-cli info` lists them). `obj:class()`, `obj:path()`, `obj:get("Duration")` / `Format` / `SizeX`.
* Visible-ness: hero position near the object (`pawn:set("Location", {x=..,y=..,z=..})`), camera as in 05; capture the window (not the desktop) with the game-automation tooling at a fixed window size so screenshots compare.
* Collision of a prop: push the hero at it with a velocity set (05 used speed 4000 into the pillar) and read the stop position.
* Reload: run `map` of the test map twice, then a stock map, to catch refcount/unload crashes.
* Audio: spawn an enemy with `forge.call(pawn, "Spawn", arch:get("Class"), ...)` (MODDING.md) and hit it with `TakeDamage`; the hurt cue plays on damage. For a looping ambient cue read `AudioComponent.bWasPlaying`/`bAutoPlay` via the bridge and have the human confirm.
* Crash: copy `ForgeMods\crash-*.txt`; note the module+offset; compare with the known `DINPUT8.dll+0x1c34b` (bad `forge.find`) and `DunDefGame.exe+0x371778` (Frostdale `ClientTravel`) so they are not misattributed.

## 4. What each outcome means

* A1 pass + A3 pass: all three storage routes work; build items on route 2 (Startup replace-in-place) and generated maps on route 1 (embed). Continue with S3-S6 of `03`.
* A1 pass, A3 fail: custom content only inside map packages for now; ship props/sounds/enemy skins via maps and via lua rules on loaded objects; investigate Startup patching (bulk offsets, size growth) offline.
* A1 fail on textures but mesh ok: the Texture2D serializer (sibling) is wrong or streaming flags matter; test the stock-texture-copy variant, then `NeverStream` and mip count.
* A2 pass: standalone mod packages are viable (`CookedMods`), which unlocks sharing mods as small files. A2 fail: stay with embed + Startup.
* A5 fail with a crash only for the custom wave: the Ogg is accepted by our validator but not the game's decoder; try a re-encode with different settings, a stock setup header, then S7's encoder is the only fully controlled route.

## 5. Cleanup checklist (do it even after a failure)

1. Delete every `FA_*.upk` from `CookedPCConsole` and `CookedMods`; `CookedMods` empty.
2. `Startup_INT.upk`: Restore through the tool, then compare md5 with `fb261970935bef6ab62311bfde69bb4b`; same for any other Startup_* touched.
3. Restore saves, `ForgeMods\data`, `forge.ini` from the backups and compare md5.
4. Run Steam "Verify integrity" only if a stock file was overwritten without a backup.
5. Write `05-ingame-results.md` in this folder: result table (id, file, result, evidence), what each failed attempt taught, not-verified list.
