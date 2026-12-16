# Frostdale (no game type) and CrystalArea1 (scripted boss level)

Offline research on COPIES of the real packages (scratch `D:\ddlimits`, parsed with `server/mapgen/pkgmodel.js`). Sections 1 to 6 and the appendices were written offline; **section 7 holds the game test of 2026-12-15 (32-bit)**, which corrects some of the offline guesses.
Tags: **[E]** read from the package bytes, **[I]** inferred from several [E] facts, **[H]** hypothesis that needs the game. Test plan: `frostdale-test-plan.md`.

## 1. Corrections to what MODDING.md says today

* `SPECSV` / `SPECS3` (`DD_SnowyVillage2` / `DD_SnowyVillage3`; override `CTF_GameInfo` / `CTF_MultiFlag_GameInfo.uc`, WorldInfo lists `[CTF_GameInfo]` / `[CTF_MultiFlag_GameInfo]`) are the Frostdale **PvP** capture-the-flag maps. They are **not** `Frostdale.upk`.
  The `.uc` suffix on the SPECS3 override is real (checked in the Startup_INT entry) but irrelevant here. *Review: these facts in sections 1, 2 (scan counts 171/118/52/1, import -49, 217 Startup_INT classes, class list) and the identity facts of the section 5 event table (event names, export indexes, who sends and receives, CrystalArea2..6 without map info) were re-derived from the packages and match; what each Kismet chain does was not re-traced.* **[E]** No mission entry in `Startup_INT` (142 entries) has `LevelFileName` `Frostdale.udk`.
* `Frostdale.upk` (package version 678/2, 39 MB compressed, 75 MB unpacked, 10575 exports) is an early **Delivery / Christmas** level: it has the
  Santa-delivery map info `DunDefSpecial.DunDefMapInfo_Delivery`, the objective text "Pick up presents from Santa's bag, and Deliver them to the Present Trees!", the Kismet events
  `AllPackagesDelivered` and `SantaIdle`, and the standard wave prefabs (`Prefab_CoreGameplayCycle_Seq`, `Prefab_PerLevelWaveSpawners_Seq`, `Prefab_CoreVictoryEvent_Seq`, 8 PlayerStarts, 1 `DunDefCrystalCore`). **[E]**
  Its siblings are the shipped Christmas levels `DD_Christmas` (SPECXM) and `DD_SilentNight` (SPECX2). **Review correction [E]:** the object counts (28 BlockingVolumes, 53 tower-prevention volumes, 8 PlayerStarts, 1 core) match `DD_Christmas` only;
  `DD_SilentNight` has 93 BlockingVolumes and 16 tower-prevention volumes (8 PlayerStarts, 1 core), and has no `SantaIdle` name. So Frostdale is a near copy of the early `DD_Christmas`, not of `DD_SilentNight`.
* **Review warning [E], the "standard wave prefabs" are early and thin.** Frostdale has the prefab sequences by name, but far fewer objects than the shipped sibling: `Prefab_CoreGameplayCycle_Seq` 36 exports (DD_Christmas 244), `Prefab_PerLevelWaveSpawners_Seq` 413 (486),
  `Prefab_PerLevelStartup_Seq` 18 (46) and `Prefab_CoreVictoryEvent_Seq` **1** (35): that victory prefab holds one `GiveEquipmentToPlayers` and **no `DunDef_SeqAct_LevelVictory`** (DD_Christmas has one; Frostdale has no LevelVictory action anywhere, only one `DunDef_SeqAct_GameOver`).
  So a correct game type (variant A or B) may still not give a complete Kismet-driven win/build cycle on this level; a victory would have to come from Lua (`DoLevelVictory`), and build/combat phase flow is untested. The test plan should not read "victory screen appears by itself" as the pass criterion.
* So "no game type" is not a missing feature of the level, it is **one broken field**, see 2.

## 2. How a map declares its game type [E unless marked]

Two places, both in the level package:

1. `WorldInfo.GameTypesSupportedOnThisMap` (array of class references). Scanning all 171 maps in `CookedPCConsole`:
   * 118 maps: empty list (plain wave maps, campaign levels, `DD_Entryway_03`, `DD_TheRamparts`, `EmeraldCity`, `CrystalArea1` ...). They run under the default game class: `DefaultGame=UDKGame.main` (`DefaultGame.ini [Engine.GameInfo]`).
   * 52 maps: a list with one class, for example `DD_SnowyVillage2` = `[DunDefSpecial.CTF_GameInfo]`, `DD_Christmas` and `DD_SilentNight` = `[DunDefSpecial.GameInfo_Delivery]`, the PvP maps `[UDKGame.GameInfo_Competitive]`, `DD_Forest_Assault` `[GameInfo_Assault]`.
   * **`Frostdale` = `[null]` (one entry, reference 0). It is the only map in the game with a null entry.**
2. `DunDefMapInfo*.GameInfoClasses` (the object `WorldInfo.MyMapInfo` points to). `DD_Entryway_03` has `[UDKGame.Main, DunDefSpecial.GameInfo_OgreAlly]`, `DD_Christmas` `[GameInfo_Delivery]`,
   plain maps have none. `Frostdale` has `[DunDefSpecial.GameInfo_Delivery]` (a valid import), so the map info knows the right class; only the WorldInfo list lost it.

Mission entries add a third source: `GameInfoClassOverride` (for example `DunDefSpecial.GameInfo_Wizardry`). **[I]** The game passes it as a `?game=` option when it loads the mission; maps with an empty override (SPECXM, SPECX2)
get their class from the WorldInfo list. This matches what was measured: `LoadLevel` ignores `?game=` and a map with an empty list gets the default class, and `Frostdale` ended with `WorldInfo.Game = nil`
(**[H]**, not observed: the engine looks at element 0 of the list, finds a null class and spawns no game). The simplest reading is that the cooker lost the class import of this early package; its sibling files kept it. **[I]**

Where the classes live **[E]**: the special game classes are not separate files. They are script classes inside `Startup_INT.upk` (217 classes, packages `DunDefSpecial`, `DunDefSpider`, `DunDefAtlantis`, `DunDefGiveaway`, `CDT*` ...);
`UDKGame.upk` holds `Main`, `NativeMain` and `GameInfo_Competitive`, `GameInfo_MainSixPlayer`, `GameInfo_PureStrategy`, `GameInfo_Relay`, `GameInfo_Special`.
`DunDefSpecial.GameInfo_Delivery` (super `UDKGame.Main`) and `DunDefSpecial.DunDefMapInfo_Delivery` (super `UDKGame.DunDefMapInfo`, extra properties `NumDropOffsPerPoints`, `DUPerWave`, `DropPointsPerWave`, `NumPlayerTimeMultiplier`, `DifficultyTimeLimits`) exist.
The full list of GameInfo classes in this build is in the appendix (A).

A stock precedent for "Delivery map info, plain wave game" exists **[E]**: `DD_SilentNight_Campaign` (mission `CDTSIL`, "Frostdale Royal Court", override blank) has a `DunDefMapInfo_Delivery`, an empty game type list, no `GameInfoClasses`, and empty Delivery arrays.

## 3. Why the null read happens (not proven)

The crash was `PlayerController.ClientTravel("Frostdale.udk?game=UDKGame.Main")` -> access violation at `DunDefGame.exe+0x371778`, a null read right after the level's actors are initialised.
No disassembler was available offline, so the instruction was not read. Two hypotheses that fit the data, both pointing at the same repair:

* **H1** the engine checks the requested class against the map's supported list; `UDKGame.Main` is not in it (`[null]`), the check walks the list and dereferences the null element.
* **H2** the Delivery map info / Kismet (`AllPackagesDelivered`, `SantaIdle`, Delivery prefab data) assumes `WorldInfo.Game` is a `GameInfo_Delivery` and casts it; under `Main` the cast result is dereferenced.

Why neither is easy to tell apart: H1 predicts the same crash for `?game=DunDefSpecial.GameInfo_Delivery` on the **stock** file (the null entry is still there); H2 predicts that this URL does not crash.
Test 3.1 of the test plan separates them. Either way a copy whose list is correct (variant A) removes both, because it looks exactly like `DD_Christmas`.

## 4. The patched copies (design)

`server/mapgen/patchmap.js` applies a JSON recipe to a copy and writes `<output>.upk` (uncompressed, tables moved to the end, same writer as the map generator whose output loads in the real game).
The root package is renamed and gets a new GUID (so the copy and the stock file never clash in the GUID cache). The stock file is only read.

| Variant | Recipe | What it changes | Expected result |
|---|---|---|---|
| A `FG_Frostdale` | `frostdale-recipes/FG_Frostdale.recipe.json` | `WorldInfo.GameTypesSupportedOnThisMap = [DunDefSpecial.GameInfo_Delivery]` (the import already exists, index -49). One export changes. | Same declaration as `DD_Christmas`: Delivery game on this level. |
| B `FG_FrostdaleCampaign` | `frostdale-recipes/FG_FrostdaleCampaign.recipe.json` | Delete the WorldInfo list, delete `MyMapInfo.GameInfoClasses`, empty `DropPointsPerWave` / `DUPerWave`, delete `DifficultyTimeLimits` / `NumPlayerTimeMultiplier`. Two exports change. | Copies `DD_SilentNight_Campaign`: normal wave game under `Main`, Delivery map info kept. |

Usage:
```
node server/mapgen/patchmap.js research/limits/frostdale-recipes/FG_Frostdale.recipe.json --out D:\ddlimits\out
node server/mapgen/patchmap.js --inspect D:\ddlimits\out\FG_Frostdale.upk       (prints game type list, map info class, GameInfoClasses)
```
Recipe format and the ops (`setObjectArray`, `setObject`, `setInt`, `setFloat`, `setBool`, `setName`, `setString`, `setIntArray`, `setFloatArray`, `setEnum`, `setBytes`, `deleteProp`, `setClass`) are documented at the top of `patchmap.js`.
Selectors: a full path, `{"class":"WorldInfo","index":0}`, `@WorldInfo`, `@MyMapInfo`. `createImports` adds `Package.Class` imports (used by `UDKGame.Main`, `UDKGame.DunDefMapInfo`). `expectSource` refuses a wrong input file.
Safety: refuses output inside `<game>\UDKGame`, `<game>\Binaries`, `<game>\Engine` or any `CookedPCConsole` folder, and refuses to overwrite its source. Copy the finished file by hand, with the game closed.

Verification done offline (`node tests/patchmap-tests.js`, 118 checks after the review additions, ~14 s): both outputs re-parse with `pkgmodel.js` and `upk.js`, only the intended exports differ (every other export is byte-identical, 10573 of 10575 for B), the name / import tables only grow,
the new GUID is set, the build is deterministic, the stock file's md5 is unchanged, the game folder gets no file. **Not verified:** that the game accepts the file and starts the game mode (test plan).

Alternatives considered and rejected: starting the stock file with another travel URL (`?game=DunDefSpecial.GameInfo_Delivery` through `ClientTravel`) is kept as probe 3.1 of the plan, but it leaves the null entry in place;
creating a game class from Lua is not possible (game classes are script objects loaded from `Startup_INT`; the loader can call functions and set properties of existing objects, not define classes); patching `Frostdale.upk` in place is not allowed by the project rules and would also change the stock level.

## 5. CrystalArea1: what completes the boss fight

Package facts **[E]**: `CrystalArea1.upk` has plain `DunDefMapInfo`, an empty game type list, no `Prefab_CoreGameplayCycle` / `PerLevelWaveSpawners` / `Prefab_CoreVictoryEvent`, and **no** `DunDef_SeqAct_LevelVictory`.
Its only end-related actions are four `DunDef_SeqAct_GameOver` (defeat, one per crystal core `DunDef_SeqEvent_CoreDeath`, followed by the "OhNo" camera). The levels `CrystalArea2..6` have no map info at all.
Its parent flow (the "crystal quest": `DunDefCrystalQuest.GameInfo_CrystalQuest` / `GameInfo_Finale`) is **not defined anywhere in this build** (scan of `UDKGame`, `Startup_INT`, `Engine`), so nothing outside the level can send the events below.
All remote events are `SeqEvent_RemoteEvent` objects; paths are relative to `TheWorld.PersistentLevel.`; `#n` is the export index in the package.

| Event name | Object (path, export) | What it does |
|---|---|---|
| `StartArea1` | `Main_Sequence.SeqEvent_RemoteEvent_1` #10578 | `SetupCores`, toggles PlayerStarts and minimap on, `DunDef_SeqAct_TeleportPlayers_0`, destroys towers, `SetTowerUnits` 175 (the part `maps.lua` already fires) |
| `SetupEnemiesArea1` | `Main_Sequence.SeqEvent_RemoteEvent_2` #10579 (also `Main_Sequence.BossFight.SeqEvent_RemoteEvent_2` #10559) | scales the wave entries of the 7 core spawner sequences and the Wyvern / Ogre / Sharkman / Djinn / Spider / Copter spawners |
| `SpawnEnemiesArea1` | `Main_Sequence.SeqEvent_RemoteEvent_3` #10580 | starts those spawners |
| `BossSpider` | `Main_Sequence.BossFight.SeqEvent_RemoteEvent_0` #10558 (and `Main_Sequence.CrystalBots.SeqEvent_RemoteEvent_1` #10571) | starts the boss fight: speedy build, max enemies, `BossTimer` (15 s countdown "The Boss Approaches...") |
| (no event) | `BossFight.BossTimer` "Finish" -> `BossFight.SeqAct_Interp_0` "Completed" -> `BossFight.DunDef_SeqAct_ToggleBossMode_1` -> `BossFight.DunDef_SeqAct_EnemyWaveSpawner_1` | spawns the boss ("Artificial Spider Queen") with boss music |
| `TestSpider` | `Main_Sequence.BossFight.SeqEvent_RemoteEvent_3` #10560 | goes straight to `ToggleBossMode_1`: **skips the timer and the intro**, boss spawns at once (a test hook in the level) |
| `BossDied` | sent by `Main_Sequence.BossFight.SeqAct_ActivateRemoteEvent_0` #10479 | fired when `EnemyWaveSpawner_1` reports "100% Killed" (together with the "Boss Defeated!" notification, `SeqAct_SetBool_0`, `ToggleBossMode_0` = boss mode off). 14 `BossDied` events (spawner sequences #10550-#10566) stop every other spawner |
| `FinishedWaveSpawning` | sent by `BossFight.SeqAct_ActivateRemoteEvent_4` #10481 | after boss mode ends; stops the `CrystalBots` spawners |
| `FinishArea1` | `Main_Sequence.SeqEvent_RemoteEvent_0` #10577 | **nothing in the level sends it**. It activates `Main_Sequence.SeqAct_ActivateRemoteEvent_0` #10484 = `FreeHero` |
| `FreeHero` | `Main_Sequence.SeqEvent_RemoteEvent_4` #10581 -> `SetupCores` "Stop" (destroys the cores); `Main_Sequence.ImprisonedHero.SeqEvent_RemoteEvent_7` #10576 -> cutscene `SeqAct_Interp_9`, collision change, `StopMusic` | frees the imprisoned hero; the cutscene's "TurnOnPortal" notify sends `TurnOnPortals` (`ImprisonedHero.SeqAct_ActivateRemoteEvent_2` #10483) which no event in the level receives |
| `StopArea1` | `Main_Sequence.SeqEvent_RemoteEvent_5` #10582 | undo of `StartArea1` (hide level, stop cores, toggle starts off) |

So **[I]**: killing the boss fires `BossDied` automatically and that is the whole in-level "boss fight completion". The level never calls a mission victory itself; `FinishArea1` (hero cutscene, portals) is what the missing parent flow would send afterwards.
A victory screen has to come from the game: `DunDefGameReplicationInfo.DoLevelVictory()` (the function every stock wave map reaches through `Prefab_CoreVictoryEvent_Seq` -> `DunDef_SeqAct_LevelVictory`; `bDoLevelVictory` on the GRI is the flag;
`IsLevelVictory()` / `IsGameplayFinished()` read it). `forgeprogress.lua` already calls `forge.call(gri, "DoLevelVictory")` for shortened levels and that was observed to show the victory panel (`research/newmaps/05-ingame-results.md`);
for CrystalArea1 specifically it is **not tested**.

### Lua (proposal, not in any mod; same pattern as `fireEvents` in `maps.lua`)

Caution from `MODDING.md`: objects of one class share one `path()`, so select events by `EventName` (and `obj:id()` if you must tell two apart), not by path. All events of the same name fire, which is what the level expects (14 `BossDied`).

```lua
-- fire every level event with this EventName (same helper as maps.lua fireEvents, name match is exact here)
local function fire(name)
  local wi = forge.all("WorldInfo")[1]; local pc = forge.all("DunDefPlayerController")[1]; local n = 0
  for _, ev in ipairs(forge.all("SeqEvent_RemoteEvent")) do
    local ok, nm = pcall(function() return tostring(ev:get("EventName")) end)
    if ok and nm == name and pcall(forge.call, ev, "CheckActivate", wi, pc, false, {}, false) then n = n + 1 end
  end
  return n
end

-- boss now (skips the 15 s timer and intro): fire("TestSpider")        -- boss spawns, fight runs
-- regular start of the boss fight:             fire("BossSpider")      -- timer, intro, boss
-- after the boss is dead (BossDied came from the level):
fire("FinishArea1")                                                      -- hero cutscene, portals event
local gri = forge.all("DunDefGameReplicationInfo")[1]
if gri and not gri:get("bDoLevelVictory") then forge.call(gri, "DoLevelVictory") end   -- victory screen (untested for this level)
```
To detect "boss dead": poll the enemy list for the boss after it spawned (the spawner's "Spawned Enemy" output feeds `BossFight.SeqVar_Object_8`, the boss actor), or watch for the level's own `BossDied` activation
(`SeqAct_ActivateRemoteEvent` #10479); whether the loader can hook that script function was not checked.

Not verified (needs the game): that `TestSpider` really spawns the boss, that `FinishArea1` plays the cutscene without the missing flow, that `DoLevelVictory` works on this level, and that `BossDied` fires on a real kill.

## 6. Other maps with the same failure mode [E, with a caveat]

Classes named in `GameTypesSupportedOnThisMap` that are not defined in `UDKGame` / `Startup_INT` / `Engine` of this build (they may live in DLC packages that were not scanned): `DunDefCrystalQuest.GameInfo_Finale`
(AquaGauntletGeo_EG, DD_BossRush, DD_BossRush_TBR, SkyGauntlet_EG, SkyGauntlet_EG_TBR2), `DunDefCrystalQuest.GameInfo_CrystalQuest` (DD_Steampunk_TBR), `CDT.*` (Race, SurvivalTimeLimit, AssaultReturnia, EterniaGauntlet, Returnia, NewFinale, TBR2, TurkeyAlly),
`CDT4.GameInfo_Lunar` / `GameInfo_Payload`, `CDT8.GameInfo_wanderingHeart`, `TW_GameInfo.TW_GameInfo` (Tower_Wars). The same applies to mission-entry overrides `DunDefCrystalQuest.*`, `CDT.*`, `CDT4.*`, `DunDefSpecial.GameInfo_NoPlayerScaling`
and the typo `UDKGame.GameInfoCompetitive`. Those levels will behave like Frostdale (no game or a fallback) when started; Frostdale is the only one whose entry is literally null.

## Appendix A: GameInfo classes in this build (Startup_INT + UDKGame + Engine)

`UDKGame`: `Main` (< `NativeMain` < `Engine.GameInfo`), `GameInfo_Competitive`, `GameInfo_MainSixPlayer`, `GameInfo_PureStrategy`, `GameInfo_Relay`, `GameInfo_Special` (all < `Main`).
`DunDefSpecial`: `GameInfo_Delivery` (< Main), `GameInfo_UberDefense` (< Main), `GameInfo_VDay2` (< Main), `CTF_GameInfo` (< `GameInfo_Competitive`), `CTF_MultiFlag_GameInfo`, `CTD_GameInfo` (< CTF),
`GameInfo_AroundTheWorld`, `GameInfo_Assault`, `GameInfo_Chicken`, `GameInfo_GoldenTokens`, `GameInfo_KillEnemiesTimeLimit` (+ `_Uber`, `_Uber6`), `GameInfo_NoTowers`, `GameInfo_OgreAlly`, `GameInfo_RainingGoblins`, `GameInfo_UberAssault`, `GameInfo_Wizardry`, `GameInfo_ZippyTerror` (< `GameInfo_Special`).
`DunDefSpider`: `GameInfo_PortalDefense` (< Special), `GameInfo_VDay` (< Main). `DunDefAtlantis.GameInfo_RisingWater` (< Special). `DunDefGiveaway.BurningArenaGameInfo` (< Main). `Engine.MCPTools`.
Map info classes: `UDKGame.DunDefMapInfo`, `DunDefSpecial.DunDefMapInfo_Delivery`, `DunDefSpecial.DunDefMapInfo_KillEnemiesTimeLimit`, `DunDefSpider.DunDefMapInfo_PortalDefense`, `DunDefSpider.DunDefMapInfo_VDay`.
(Regenerate with the scratch scripts described in the lead's report; the scan reads class exports of the three packages and follows `sup`.)

## Appendix B: review of `patchmap.js` (2026-12-15)

Fixed: (1) `setEnum` / `setBytes` with a struct kept the OLD enum/struct name of an existing property; it is now replaced (untested, the synthetic package has no byte property);
(2) renaming the root package renamed every export/import that shares the name-table entry (real example: `LobbyLevel.upk`); now refused with an error (Frostdale is not affected);
(3) a `Package.Class` value whose package part is an export of the package (typo such as `TheWorld.Foo`) silently created a bogus import; now refused;
(4) the verifier forgave a changed table row of ANY top-level Package export; now only the renamed root;
(5) `--help` exited 2. Known limits, not fixed: a new `Package.Class` import is not checked against the game's classes (the report prints `addedImports`; read it), `setIntArray` / `setFloatArray` / `setObjectArray` do not check the existing element type, static-array
properties (index > 0) are not addressable, `forbiddenOutput` does not follow symlinks or junctions.

## 7. Game test, 32-bit, 2026-12-15 (results of the test plan)

Setup: `patchmap.js` built `FG_Frostdale` (variant A), `FG_FrostdaleCampaign` (variant B), plus two controls (`FG_Noop`: Frostdale with only the rename and a new GUID; `FG_CA1`: the same for `CrystalArea1`); the copies were put into `CookedPCConsole` with the game closed and removed afterwards.
Loaded from the menu with `map <stem>` (`LoadLevel`), hero Aliz, `maps.lua` as in the repository. Evidence: bridge reads of `WorldInfo.Game`, the controllers, the enemy list, the log and screenshots.

| Check | Variant A `FG_Frostdale` | Variant B `FG_FrostdaleCampaign` | Stock `Frostdale` (control) |
|---|---|---|---|
| A1 loads, no crash | yes, ticks for minutes | yes | yes (`LoadLevel`), as before |
| A2 `WorldInfo.Game` | `GameInfo_Delivery` | `Main` | nil |
| A3 GRI | 1 (`WaveNumber` 1, `FinalWaveNumber` 0) | 1 | 0 |
| A4 hero | spawned by the game itself (`DunDefPlayerController_Delivery` with a `DunDefPlayer`, health 352, at 17044,25267) **also with `maps.lua` scripted starts and "fix_spawn" switched off** | pawn present | none |
| A5 waves | **no build phase and no waves**: this level is scripted (see below); after `maps.lua` fires its events enemies spawn (a SharkMan within 25 s, 7 enemies in the first minute) | same | none |
| A8 way out | `ClientTravel("MenuLevel")` worked | worked | worked |

What the level really is **[E, from the running game]**: its remote events are `StartArea1`, `SetupEnemiesArea1` (x12), `SpawnEnemiesArea1`, `SpawnChestsArea1`, `SetupEnemyGroups_MonsterFest`, `BossSTart` (x13), `BossSpawned` (x14), `BossDied` (x13), `FinishedWaveSpawning` (x13), `FreeHero`.
It is a scripted boss level of the CrystalArea1 kind ("Monster Fest"), not a Christmas wave level: the guess of section 1 that the wave prefabs give a build/combat cycle was wrong (`FinalWaveNumber` stays 0).
`scriptedLevel()` of `maps.lua` therefore recognises it and fires `StartArea1`, `SetupEnemiesArea1` (12) and `SpawnEnemiesArea1`; that is what makes enemies come. A boss kill / victory flow was not tested here (the boss class is unknown;
`maps.lua`'s "Win scripted levels" would finish it the way it finishes CrystalArea1: boss gone, `FinishArea<N>`, `DoLevelVictory`).

H1 / H2 of section 3 are not separated (the probes of test plan section 3 were not needed). The null game type list is the cause: a copy whose list is `[GameInfo_Delivery]` (A) and a copy whose list is empty (B) both run, the stock file with `[null]` does not.

**Open blocker, a message box.** Every load of any of the four Frostdale copies shows a modal Windows message box **"Attempted to load official map in a non-official manner"** (a native check in `DunDefGame.exe`, next to the strings
`DefaultServerGame` and `?load`; not in any package). The game is frozen until OK is pressed (the bridge stops answering), after OK the level runs normally. Controls: the stock `Frostdale.upk` loaded through the same `LoadLevel` does not show it, neither does `CrystalArea1` or `FG_CA1` (a renamed copy
of `CrystalArea1`); `FG_Noop` (nothing but the rename and a new GUID) and a copy named `FG_Snowdale` do. So it does not depend on the name or on the game type: the engine recognises the Frostdale content (probably by its level data) and refuses it from another file name. Not understood further (no disassembly). Ideas for the lead:
a loader hook on `MessageBoxW` that auto-answers this one text (the loader is the lead's), or finding the check next to the strings. Until then `map Frostdale` works but the player must click OK once per load.

Conclusion: **Frostdale is playable as a scripted level with the patched copy**; `maps.lua` redirects `map Frostdale` to `FG_Frostdale` only when its setting `patched_frostdale` is on (default off; with the file missing the game returned to the menu, live review 2026-12-15) (it has to be installed before the game starts; the tool has no install route for it yet, copy by hand after `patchmap.js`). Not tested: 64-bit, multiplayer, the Delivery rules (presents / trees), the boss, a mission menu entry.

## 8. The modal box identified and dismissed; game test 32 and 64-bit, 2026-12-16

**The box.** It is an ordinary Windows message box shown by the game's native code: window class `#32770`, title `Message`, one static text **"Attempted to load official map in a non-official manner"** and one button `OK` (the box is owned by `DunDefGame.exe`; about 330 x 130 pixels in the middle of the 1760 x 990 window, OK at about (994, 537) in screen coordinates). It appears while the level loads, on **every** load of `FG_Frostdale` (also with the 64-bit exe), and the whole game is frozen behind it: the Lua loader runs on the game thread, so no timer, hook or bridge script runs until it is closed. That is why it cannot be dismissed from Lua (nothing of the mod set executes while it is up); the loader could answer it with a hook on `MessageBoxW` / `MessageBoxA`, but this check is the game's own refusal to load official content from a changed file, so it was left alone and the click is done from outside.

**How it is dismissed.** A real mouse click on the OK button, from a helper that finds the box by process id (`tests/smoke/dialog.ps1 -ProcId <pid> -Action click`: enumerates the top-level windows of the game process, takes the one of class `#32770`, takes its `OK` child, brings it to the front, moves the mouse to the middle of the button and clicks, 250 ms after the move). `node tests/smoke/smoke.js --frostdale` does it as part of the test (the mouse moves for about a second; do not touch it).

**Result (patched copy `FG_Frostdale`, variant A).**

| Check | 32-bit | 64-bit |
|---|---|---|
| box appears, click on OK closes it, level continues | yes | yes |
| `WorldInfo.Game` | `GameInfo_Delivery` | `GameInfo_Delivery` |
| hero | `DunDefPlayer` of `DunDefPlayerController_Delivery`, health 352, spawned by the level's flow | same |
| scripted events (`maps.lua`, `fix_spawn`) | "fired its own events (start 1, setup 12, spawn 1)" about 20 s after the load | same (enemies 0 after 20 s, 3 after 30 s) |
| enemies | only `DunDefSharkMan` (5 to 8 alive; 224 killed in 3 minutes, they keep coming; nothing else spawned) | 3 SharkMen after 30 s |
| boss | **none spawns.** Firing the 13 `BossSTart` events and `SetupEnemyGroups_MonsterFest` again changed nothing. The spawner prefab in this early version of the level has the shark spawner wired up; the boss groups are not. | not tried (same level data) |
| victory | not reachable by playing; `Maps.finishScripted(...)` (what `maps.lua` runs when a boss dies) plays the finish and sets `bDoLevelVictory` = true | same |
| leave | `forgeleave` returns to `MenuLevel` (first request) | same |

So Frostdale is playable as an endless shark-man arena with a hero and a victory that has to be forced (setting "Win scripted levels" only finishes it when a boss dies, and there is none). Not tested: the Delivery rules (presents, trees: the level has no present actors), multiplayer, a mission menu entry. The modal box remains on every load and needs the click.
