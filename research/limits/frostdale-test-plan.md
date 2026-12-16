# Frostdale game-test plan (for the game worker)

**Done 2026-12-15 (32-bit): results in `frostdale.md` section 7.** Variant A and B both load and spawn the hero; the level is scripted (no waves); every load shows the modal message "Attempted to load official map in a non-official manner". Original plan follows.

Goal: find out which of the offline-prepared variants of `Frostdale.upk` gives a playable level, without ever risking the stock file.
Background and evidence: `research/limits/frostdale.md`. Everything below is **unverified in the game**; the offline part (patched files re-parse,
only one or two exports differ, the source is untouched) is covered by `node tests/patchmap-tests.js`.

## 0. Preparation (offline, no game running)

1. Build the copies into a scratch folder (never into the game):
   ```
   node server/mapgen/patchmap.js research/limits/frostdale-recipes/FG_Frostdale.recipe.json     --out D:\ddlimits\out
   node server/mapgen/patchmap.js research/limits/frostdale-recipes/FG_FrostdaleCampaign.recipe.json --out D:\ddlimits\out
   ```
   Each file is about 75 MB (the stock file is compressed, the copy is not; the loader and the game read both).
2. Close the game. Copy `FG_Frostdale.upk` and `FG_FrostdaleCampaign.upk` into `UDKGame\CookedPCConsole` (a file added while the game runs is not found,
   `research/newmaps/05-ingame-results.md`). Do not edit `Frostdale.upk` itself. To undo: delete the two copies.
3. Back up the usual things first (saves, `ForgeMods\data`, config) as in the earlier QA rounds.

Names: `FG_Frostdale` = variant A (Delivery game type, copies what `DD_Christmas` declares), `FG_FrostdaleCampaign` = variant B (plain wave game `UDKGame.Main` with the Delivery map info, set up like the stock campaign map `DD_SilentNight_Campaign`).

## 1. Variant A: `map FG_Frostdale` (expected: playable Delivery level)

Start the 32-bit game, single player, from the menu with a hero, then in the console / mod menu: `map FG_Frostdale`
(`maps.lua`: `LoadLevel("FG_Frostdale.udk")`; the file is `FG_Frostdale.upk`).

| # | Check | Pass | Notes |
|---|-------|------|-------|
| A1 | Level loads, no crash | the level is shown, game keeps ticking for 30 s | the stock-file crash was at `DunDefGame.exe+0x371778` |
| A2 | Game class | `forge.all("WorldInfo")[1]:get("Game")` is not nil and its class name is `GameInfo_Delivery` | stock Frostdale: nil |
| A3 | GRI exists | `forge.all("DunDefGameReplicationInfo")[1]` is not nil; `FinalWaveNumber` / current wave readable | |
| A4 | Hero spawns | one `DunDefPlayerController` with a `Pawn` within 10 s, at one of the 8 PlayerStarts, without `maps.lua` firing the scripted-level fallback | `maps.lua` must NOT report "fix_spawn" actions (check the log); if it does, the game mode did not start its own flow |
| A5 | Build phase and wave 1 | build timer shown; after `ServerWantToSkipBuildPhase(true)` enemies spawn (log the classes) | uses `Prefab_PerLevelWaveSpawners_Seq` of the level |
| A6 | Delivery rules | the objective text "Pick up presents from Santa's bag, and Deliver them to the Present Trees!" is shown (it is `DunDefMapInfo_Delivery.DefaultMissionObjectiveText`) | this level has no `SpawnSanta`/present actors beyond what the Kismet owns; if there are no presents to carry, A4/A5 are still a pass and the delivery part is "not playable" |
| A7 | Wave cycle completes | at least wave 1 ends and wave 2 build phase starts | the map info says `WaveToStartAt = 5`: the first wave may be wave 5. Record what the counter says |
| A8 | Leave the level | `ClientTravel("MenuLevel")` returns to the menu without a crash | the way out of a level (`MODDING.md`) |

If A1 crashes: record the module + offset of the crash (same as before). The same offset as the stock crash means the null read is not the game-type
list (see "open questions" in `frostdale.md`); go to section 3.

## 2. Variant B: `map FG_FrostdaleCampaign` (expected: plain wave map under `Main`)

Same checks A1 to A8, with these changes: A2 expects a `Main` instance (class name `Main`) and A6 is dropped (no delivery rules; the Delivery map info is still the level's
`MyMapInfo`, exactly like the stock level `DD_SilentNight_Campaign` which plays as a normal wave level).
Extra check B1 (control that proves the pattern in this build): `map CDTSIL` ("Frostdale Royal Court", `DD_SilentNight_Campaign`, override blank) must also start a normal wave game with `Main`.

**Review note [E]:** Frostdale's Kismet is an early version: `Prefab_CoreVictoryEvent_Seq` has no `LevelVictory` action and `Prefab_CoreGameplayCycle_Seq` is much smaller than in `DD_Christmas` (frostdale.md section 1). Do not require A7/victory by itself as a pass criterion; record what happens and, if needed, call `DoLevelVictory` from Lua.

If A works, B is only needed when the Delivery rules get in the way (for example you want normal waves on this map).

## 3. Fallback probes (only if sections 1 and 2 both crash or give no game)

Order matters: each probe can crash the game, so restart between them and record the crash offset.

1. Stock file, correct class: `ClientTravel("Frostdale.udk?game=DunDefSpecial.GameInfo_Delivery")` from a `DunDefPlayerController`.
   The earlier crash used `?game=UDKGame.Main`. **Review fix (H1/H2 were swapped here and contradicted frostdale.md section 3):** if this one crashes at the same offset, H1 holds (the engine walks the list and hits the null entry, whatever class is requested) and a patched copy is required;
   if it does NOT crash, H2 is more likely (something casts `WorldInfo.Game` to a Delivery class when the game is `Main`), and a patched copy is still the repair.
2. Stock file, no `game=`: `ClientTravel("Frostdale.udk")`; record `WorldInfo.Game` (expected nil, as with `LoadLevel`).
3. A control with a stock Delivery map: `map SPECXM` (`DD_Christmas`) and `map SPECX2` (`DD_SilentNight`). Both declare the Delivery game exactly like variant A.
   Expected: they play. This tells whether Delivery works at all in this build (the classes live in `Startup_INT.upk`, so they should).

## 4. Pass criteria for the report

* Variant A or B reaches A4 (hero spawned by the game's own flow) and A5 (a wave spawns): "Frostdale playable as <variant>".
* Record per variant: loaded yes/no, crash offset if any, `WorldInfo.Game` class, wave counter / final wave, the log lines of `maps.lua`.
* If a variant works, tell the lead: the next step is wiring it in (mission entry through `server/missions.js`, `GameInfoClassOverride` left blank,
  file shipped by the mod tool); that is not part of this plan.

## 5. Things that are NOT part of this plan

Multiplayer, 64-bit (repeat A1 to A5 once with `Play 64-bit with Mods.bat` when the 32-bit run passes), loot / XP balance of the level, the other
`DD_` maps. Do not run `patchmap.js` with `--out` pointing into the game folder: it refuses on purpose; copy by hand.
