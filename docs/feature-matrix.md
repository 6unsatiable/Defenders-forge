# Review fixes (2026-12-16)

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| replay with subtitles on: a Forge notice is recorded once | 32 | broken-fixed | one `mod` event per notice in the replay file (two before) | |
| speedrun: export of a lost run, wave shown after a game over | 32 (wave also 64) | broken-fixed | export has `"victory":false` (was null); screen shows W1 after losing wave 1 | |
| hudedit reset all also resets the subtitle panel | 32 | broken-fixed | `off_x` 50 back to 0 | |
| subtitles: one line per boss, history tags once | 32 (tags) | partially | history shows one tag; two goblins have the same object path, ids differ | boss line not seen in the game |

---

# Feature matrix: accessibility mods, content pack and map pack (forgepad, colorblind, hudlayout2, subtitles, forgepack, contrib/levels)

Tested 2026-12-16 in the real game with 61 mods loaded, window 1760x990, one hero (level 10). 32-bit single player unless the row says otherwise. No controller is connected to this PC: controller buttons were sent as `Console.InputKey` events with the game's own key names.

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| forgepad: key names | 32 | partially | the same XboxTypeS_ and Gamepad_ names are bound in the game's `UDKInput.ini` | no physical controller: not seen that a real pad sends them |
| forgepad: chord, move, select, back, page, close, switched off, hint line, menu page | 32 (chord and move also 64) | broken-fixed | LB+Back opened the menu, cursor followed the D-pad and stick, A opened the item box, triggers paged, Back closed | keyboard injection fallback works (no `ForgeMenu.act` needed); hint line was wider than the menu, now shrinks |
| forgepad: draft pick | 32 | verified | D-pad up picked modifier 2 of a run modifier draft | roguelike draft not run |
| colorblind: four palettes, preview card, exact restore | 32 (deuteranopia also 64) | broken-fixed | menu, switches and subtitle colours changed; screenshots compared; theme values back after `off` | the preview card was under the menu and its switch stayed ON after a reload: both fixed. Not judged by colour-blind players; game HUD colours are not changed |
| hudlayout2: outlines, drag, right click reset, arrows, wheel resize, save and load, Esc | 32 (start and stop also 64) | verified | real mouse: damage meter dragged, `meter_dx=616` in settings.ini; scale 1.0 to 1.2 with the wheel; layout saved and loaded | the minimap has no wheel resize (its size is not registered as a panel scale) |
| subtitles: wave start and end, hero down, item drop, achievement, victory, notices, history, menu page | 32 (panel also 64) | broken-fixed | three waves played; lines seen in the history and on screen | default moved to bottom centre (bottom left covered the mana panel). Boss line not seen (no boss level played). The drop line was seen for an item created by the content pack (same hook), not for an enemy drop |
| forgepack: item give, fields, save round trip | 32 (give also 64) | verified | level, damage, stats and sell worth in the item box as designed; a copy of the save parsed with `server/save.js` had the same numbers | equipping in the item box screen was not done; all 30 items were not given one by one (3 plus 3 rewards) |
| forgepack: wave reward, page, off removes hero files, client refused | 32; host + client | verified | one item per wave at `reward_every=1`; client `pack give` answered "only the host can create items", box unchanged | pack items are no longer counted as real drops (fixed) |
| forgepack: six hero variants | 32 (titan also 64) | verified | max health, run speed, size and mana matched each profile exactly; `ch off` restored them | damage, defense, regeneration and cooldown numbers not measured in combat |
| map pack: 10 levels, 32-bit | 32 | verified | every level: hero on the floor, enemies walked to the crystal and damaged it, wave ended and the next one started | one wave per level; tower placement, flying enemies and the final wave not tried. The donor level starts at wave 2 (stock `DD_Entryway_03` does too) |
| map pack: 3 levels, 64-bit (Champions Pit, Gauntlet, Labyrinth) | 64 | verified | same checks | |

Menu bug found and fixed in `forgemenu.lua`: a page with a switch row that has a name but no value text stayed empty (`attempt to index a nil value`). `forgemenu.lua` also got `HudLayout.setPreview` for the editor.

---

# Feature matrix: gameplay mods promoted from contrib (bounties, newgameplus, bestiary, arenawaves, towerlab, lootrain, heroquests, speedrun)

Tested 2026-12-16 in the real game with the whole set of 56 mods loaded, level `DD_Lev_02` (easy, 3 waves), one hero (a Guardian), driven through the test bridge; menu pages opened with real key presses. Single player on 32-bit unless the row says otherwise. Multiplayer: 32-bit host and 64-bit client on one PC.

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| bounties: hunt, boss, swift progress, payment, tracker, menu page, progress kept over a restart | 32 | verified | "Hunt 11 Goblin", "Kill 1 boss", "under 38 s" completed, perk points rose, 3 done after restart | wave goals counted up (2/6), not completed; weekly title not earned |
| newgameplus: factors, restore, level load, offer after a win, victory reward, menu | 32 | verified | Orc 442 health at level 0, 1105 at level 6, 442 again; level 2 = x0.945 after a map load; "NG+ 2 cleared"; host x1.26 and the client saw the same enemy health | accepting an offer with `ng accept` was covered only offline |
| bestiary: entries, health and speed, damage-taken multipliers, hover card, menu | 32 | verified | 6 entries; card drawn over the Orc under the crosshair | the game exposes no percent resistances; only PawnDamageResistanceModifier / TowerDamageResistanceMultiplier (1.0 on Orc and Goblin) |
| arenawaves: factors, extra enemies, waves past the final wave, offers, pick, time limit reinforcements, off restores | 32; host + client | verified | 4 waves cleared on a 3 wave map, offers after wave 2 and 4, overtime arrivals; off restored multipliers, final wave and the infinite flag | card effects use `Perks.temp` (hp, mana, speed checked directly); regeneration and armor cards not measured |
| towerlab: recording, benchmark, record, overlay, dummies, removal, menu | 32 | partial | Fireball defense with Goblin dummies: 40 dps, 10.1 per unit (cost 4), record stored | dummies are real enemies: they can hurt defenses and count in the wave; removing them kills them (one kill each); an Ogre dummy destroyed a defense in seconds; level shown as the game's UpgradeLevel (0 = first) |
| lootrain: rain, floor / item box, rarity table, stop on disable, automatic rain, menu | 32; host + client | verified | 15 floor items; all-legendary table gave legendary items; client saw the same 5 floor items | |
| heroquests: all four steps, points, title, HUD line, menu | 32 | verified | Guardian saga complete, title "Bulwark" | other hero classes not tried (one hero in the save) |
| speedrun: splits, best, ghost difference, export, restart | 32 | verified | "NEW BEST 1:54.3", "+18.7 vs pb", `replays\speedrun_bests.json` written | |
| Host only commands refused on a client (`ng set`, `arena on`, `rain`, `lab dummy`) | pair | verified | each answered "only works when you are the host" / "host only" | |
| Progress counting on a **client** (bounties, heroquests, speedrun, NG+ rewards) | 64 client | does not work | host counted 18 kills, client 0: `forgeprogress` gets no combat phase events on a client | counted on the host and in single player only |
| Cost | 32 | measured | whole set in a wave: 1.30 to 1.42 ms per frame; these 8 together about 0.35 ms (bestiary 0.23, bounties 0.07) | 64-bit cost not measured |

Bugs found and fixed: HUD lines drawn over the damage meter and each other (new positions; text size no longer moves them); four menu pages were missing from **More** (group "Progress" is not a group of the menu); heroquests had no saga for the Guardian or Barbarian; the bestiary card never showed during play (the game hides the pointer: it now uses the crosshair) and lost its enemies on a mod reload; tower dummies walked up to the defenses; `Destroy` does not remove an enemy; the default Ogre dummy destroyed defenses (now Goblin); arena mode off left the level infinite; NG+ announced the offer twice; speedrun named every console-loaded level "unknown" and showed wave 0 during wave 1; bounty progress carried over to a different goal after a settings change.

---

# Feature matrix: group 1, core gameplay mods

QA round of 2026-12-15 (evening). Real game, this PC: 32-bit game in full, 64-bit game for the same checks (the table says where a check was only done on one build).
The whole mod set (all 46) was loaded together in every session; no Lua error reached `forge.log` (0 hits for `attempt to`, `stack traceback`, `ran too long` outside the one runaway loop that was started on purpose).
Every number below was read from the game's own objects through the test bridge (`forge.get` / `forge.call`), from `forge.log`, or seen in a screenshot of the game window.
Real key presses (`keybd_event`) and the real mouse were used for the menu, the key capture and the hotkeys; nothing was driven by injected keys except where a row says "key events" (`Console.InputKey`, the same path the real keys take).

Status words: **verified** = run in the game and the effect read back; **partially** = part of it run (the note says which part); **broken-fixed** = a real bug was found in the game, fixed in the Lua or the loader, and the fix re-run; **not verifiable** = could not be run here (the note says why).

Mods are byte-identical in `Binaries\Win32\ForgeMods\mods` and `Win64` (only the old `Win32\...\trace.lua.off` exists in one of them, it is not a mod).

## Bugs found and fixed in this round

| # | Mod | Bug (what the game showed) | Fix |
|---|---|---|---|
| 1 | `damagemeter` | Only the **first kill of each enemy class** counted per wave (5 kobolds killed: 0 kills; a Boss Rush wave of 6 ogres logged "1 kills"). Every enemy of a class has the same object path in the game, and `seenDead` / `lastHitBy` were keyed by path. Players had the same problem (one shared `pc:` key for everybody in multiplayer). | Identity by `obj:id()` (address), cleared again at the enemy's `PostBeginPlay`; players keyed by name (a second controller with the same name gets its own row); only controllers and hero pawns are cached. Re-run: 5 kobolds, 5 kills, 715 damage (32 and 64-bit). |
| 2 | `combathud` | **One health bar per enemy type** (26 enemies of 4 types had 4 entries in the tracked list): `known[path]`. Names and the boss flag were cached per path. | `known` by `obj:id()`; name and boss flag cached per class; new accessor `CombatHud.tracked()`. Re-run: 8 enemies of 3 types, 8 bars; `bars_n=3` gives 3 (32 and 64-bit). Bars seen on the enemies in a 64-bit screenshot. |
| 3 | `combathud` | After a level change from another level the **mana / cooldown panel stayed away** (64-bit, `CrystalArea1` then `CAMPDW`): the cached controller of the old level still answered `path()` but had no pawn. | Cache cleared on `DunDefGameReplicationInfo.PostBeginPlay`, the cached controller must have a pawn. Re-run: panel there right after the level change (with a real Divine Judgement cooldown). |
| 4 | `lootfilter` | **Every drop marker showed the data of the first dropped item** (info cached by object path; all dropped items share one path). | Cache by `d:id()` and checked against the item object it held. Re-run: 4 items of 4 rarities give 4 different entries (junk 119, common 92, epic 604, legendary 1205); 8 in the 64-bit game. New accessor `LootFilter.drops()`. |
| 5 | `lootfilter` | **Killing any normal goblin counted as killing the loot goblin** (the goblin was recognised by path, and goblins share it) and paid out the loot. | Recognised by `e:id()`. Re-run: a normal goblin killed with the loot goblin alive: no loot; the loot goblin killed: 3 epic items (32 and 64-bit). |
| 6 | `heroprofiles` | The profile was **not applied again after the hero respawned or in the next level** (applied once per object path; the pawn path never changes). After a respawn the hero was size 1.0 again. Switching the mod off did not put anything back. | Per controller, keyed by the pawn's `obj:id()`; reset on a new level; the replaced values are remembered and put back when the setting is switched off. Re-run: killed the hero, scale 1.0 right after the respawn, 1.25 within 1 s; off gives 1.0; on gives 1.25 (32 and 64-bit). |
| 7 | `cheats` | `mana 5000` **lasted two seconds**: the game rewrites `MaxManaPower` every 3 seconds (`DunDefPlayer.UpdateStats`), measured 5000/5000 then 5000/220. | The chosen maximum is put back after every `UpdateStats` until `mana off` (new). Re-run: 5000/5000 for 9 s; `mana off` gives 220 again. |
| 8 | `chaos` | `chaos off` did not clear a modifier rolled by hand (`chaos 6` while chaos was off kept the +50 % speed: 809.5 to 1214.3 and stayed). The settings change handler only fires when the value changes. | `chaos off` always calls the restore. Re-run: 809.5, 1214.3, 809.5. |
| 9 | `bossevents` | Same pattern: `boss off` did not clear an event started with `boss now`. | `boss off` always clears. Re-run: Boss Rush damage 0.375 then 0.3 after `boss off`. |
| 10 | `maps` | `waves=N` and the custom `mission` settings were **kept for every later level**, including levels the game loads itself (menu, replay): after `map CAMPDW waves=2` the next mission from the menu was cut to 2 waves, after `mission ogre_rush` its enemy swaps and health factor would apply to any level. Also a reload of the same scripted level was never looked at again. (Found by reading the code; the stale state was not reproduced on the old version, only the fixed behaviour was run.) | They belong to the level this mod asked for only (`armed` flag, cleared by the next level the game loads on its own); the scripted-level check restarts on every new level. Re-run: `map CAMPDW waves=2` gives 1/2, a game-style `LoadMission` after it gives the game's own 1/5. |
| 11 | loader | **A runaway Lua loop around a call into the game froze the whole game** (not responding, had to be killed): a hook that runs inside a script's `forge.call` cleared the script's deadline when it ended. Found when a test loop of `Console.InputKey` calls hung the game. | The test bridge's 1 s deadline is put back after nested hook calls. (Mod commands keep their old behaviour on purpose: the self-test needs more than 0.1 s once a hook ran inside it.) Re-run: `ERROR: the mod ran too long (stopped)`, game answering (32 and 64-bit). Loader tests 78 / 84 / 3307 / 43 checks pass. |
| 12 | loader | **Names created after the loader's snapshot read as empty text**: on a long 32-bit session `SeqEvent_RemoteEvent.EventName` of `CrystalArea1` was `""` for 27 of 34 events, so the scripted-level code found no `StartArea1` and fell back to switching player starts on (no enemies). | `NameOf` reads a name past the snapshot from the live name table; the snapshot is also rebuilt (at most every 30 s) when the name table grows, not only when the object table grows. After the change the scripted path ran (`start 1, setup 2, spawn 1`, 4 enemies) on both builds. **Caution:** the failure itself was seen once on a long 32-bit session and not reproduced on demand, so this is a fix for the diagnosed cause, not a before / after proof. |

## Matrix

"32" = 32-bit game, "64" = 64-bit game, "both" = identical result on both.

### godmode, glowunlock, skipmovies

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| godmode: load, `god` toggle, setting `enabled` | both | verified | 100 damage with god on: health 352 to 352; off: 352 to 252; on again, 50 damage: unchanged. Menu row and F7 hotkey toggled it (`god=true,false,true`). | Only the local hero is protected (`ForgeNet.isLocalPawn`); the hit has no instigator in the test. |
| godmode: multiplayer (only own pawn) | - | not verifiable | One game instance this round. Covered by the 93 / 95 offline checks and the earlier two-window round. | |
| glowunlock: hero colour above 2.0 is kept | both | verified | Hero colour `color1.r = 2.2` read back after the level loaded; log line "Kept a hero with bright colours in the game (skipped DunDefPlayerController.QuitToMainMenu)"; red glow seen in screenshots. | |
| glowunlock: setting off | - | not verifiable | With the setting off the game quits to the menu on a bright colour; not run (it would end the session). | |
| skipmovies: movie skipped | 32 | verified | Log "Skipped movie: Cinematic0" at every level start. | |
| skipmovies: setting off | - | not verifiable | Needs a movie to play; not run. | |

### hud, cheats, customitems, heroprofiles

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| hud: status panel (name, level, health, mana) | both | verified | Screenshots: "Aliz level 10 / Health 352 / 352 / Mana ...". Settings `scale` 1.6, `x` 500, `y` 300 moved and enlarged it; `show=false` removed it (screenshots). `alpha` was only round-tripped. | 0.45 to 0.65 ms per frame. Draws over the game's own inventory screens. |
| hud: F5 refills mana | 32 | verified | Mana 10 to 220/220, log "F5: mana refilled". | |
| cheats: `spawn <Enemy>` and setting `spawn_distance` | both | verified | Distance measured at 100, 700, 1500, 300: 99, 700, 1500, 300 units. Unknown name: "no such enemy", nothing spawned. | |
| cheats: `give <path>` | 32 | verified | Giraffe added to the item box (7 to 8 items); bad path: usage message. | |
| cheats: `mana <n>` | both | broken-fixed | See bug 7. | `mana off` is new. |
| customitems: `item list`, `item blazing_blade`, `item turbo_giraffe` | both | verified | Box 5 to 6 to 7 items; "Blazing Blade of Testing" level 1 damage bonus 5000; "Turbo Giraffe" level 40. Unknown key: "no item called nosuch". | Items are normal items (saved with the hero; the save was restored after the test). |
| heroprofiles: size and colours applied at spawn | both | verified | `DrawScale` 1.25, `color1` 2.2/0.3/0.1. | |
| heroprofiles: respawn, new level, switching off | both | broken-fixed | See bug 6. | |

### maps

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| `maps [text]` | 32 | verified | "CAMPDW DD_Lev_02.udk The Deeper Well, 1 missions listed". | |
| `map <tag> [difficulty] [waves=N]` | both | verified | Final wave 3, 2, 4 arrive (`wave 1/3`, `1/2`, `1/4`); difficulty from the setting `default_difficulty` and the argument; unknown option: "unknown option". | Mode words (survival, pure, mix, mayhem, hardcore) not re-run. |
| `mission <id>` (custom mission) | both | verified | `ogre_rush`: final wave 4, enemy health factor 0.63 to 0.945 (x1.5), the first wave was 3 ogres of 37164 health (goblins replaced). | |
| one-shot settings do not leak into later levels | both | broken-fixed | See bug 10. | |
| scripted level `CrystalArea1` boss completion | 32 | verified | `TestSpider` spawns the Spider Queen, two hits kill her, `maps.lua` logs "its boss is gone", fires `FinishArea1` (3 s) and calls `DoLevelVictory` (6 s): HUD VICTORY, pvpscore/hostpanel results printed. 64-bit not run. | `FinishArea1` shows nothing visible by itself. |
| `Frostdale` via patched copy `FG_Frostdale.upk` | both | partially | 2026-12-16 (smoke test `--frostdale`, 32 and 64-bit): the modal box (Windows message box `#32770`, text "Attempted to load official map in a non-official manner") is dismissed with a real click on OK; `GameInfo_Delivery`, hero spawned by the game, scripted events (start 1, setup 12, spawn 1) give SharkMan enemies, forced victory (`bDoLevelVictory`) and `forgeleave` work. **No boss spawns in this early level.** | Delivery rules, a boss, install route; the box needs the click on every load. |
| `levels.lua` runtime level scripts (`Levels.define`, `levels` command) | 32 | partially | CrystalArea1: spawned unlit cube visible and blocks the hero (collision off lets him through), placed `InterpActor` hidden; CAMPDW waves=2: wave 1 combat and wave 2 build entries ran on time, remove by id. | Reading `ForgeMods\levels` (loader area missing), Level editor generated map, 64-bit, multiplayer. |
| scripted level `CrystalArea1` | both | partially | 64-bit fresh session and after two levels: "fired its own events (start 1, setup 2, spawn 1)", 4 enemies, hero present. 32-bit after the loader change: same, 4 enemies. Before the change a long 32-bit session fell back to the "player starts on" path (bug 12). | `EmeraldCity` (ordinary wave level) and `Frostdale` (no game mode, known crash if forced) were not re-run this round. |

### forgenet, forgemult

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| forgenet: `mode`, `modeName`, `isHost`, `isClient`, `players`, `isLocalPawn`, `hostOnly` | both | verified (single player) | "0 single player host true client false players 1", `isLocalPawn(me)` true, `isLocalPawn(nil)` false. | Client behaviour: not verifiable here (one instance); 95 offline checks and the two-window round of earlier today. |
| forgemult: several owners, exact restore | both | verified | Base 0.63: owners a=2, b=3 gives 3.78; a=4 gives 7.56; clear a gives 1.89; clear b gives 0.63 (exactly the original). 64-bit on top of the vote's 0.984 base: same ratios, exact restore. | |

### forgemenu, forgekeys

(Round 2026-12-16 restyled the menu and added the HUD layout: see the last section of this file. The rows below describe the menu as it was then.)

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| Menu opens with a real Insert press, real Num 2 / 5 / 0 / 8 navigate | both | verified | State read after each real key press: `open=true page=main`, cursor 7 after six Num 2, Num 5 entered `ms:forgekeys`, Num 0 went back, Num 8 wrapped from 1 to 8. | |
| All 8 main entries and all 29 "More" pages open | both | verified | Key events: 30 of 30 entries opened (the 30th wraps to the first), 0 failures; the self-test builds all 29 pages (271 rows) without error. Hero tools: god toggled, mana 6000, speed x1.25 gave 1011.9 (809.5 x 1.25), back to 809.5; Enemies: spawn added one enemy; Items: Blazing Blade added to the box. | Item box editor and Maps pages were entered but their rows were not all exercised (earlier rounds did). |
| Themes, text size, menu size, opacity | 32 | verified | `theme=ocean`, `font 1.3`, `size 1.2`, `opacity 255` changed the panel (screenshot); the damage meter, wave preview and efficiency panels took the ocean and crimson colours (screenshots). | 64-bit not repeated. |
| Mouse: hover, click, wheel | 32 | verified | Hover moved the cursor to row 3, click entered `items`, click on "Mod settings" entered it, wheel moved `scroll` 1 to 3 to 5 and back to 3. | Right click and the wheel on 64-bit not repeated. |
| Key capture ("press a key") with a real key | 32 | verified | Enter on "Hotkey: god mode", real F7: `hk_god=F7`, warning on screen "the game uses F7 for KickAllSplits". | Rebinding the menu keys themselves was not re-run. |
| Hotkeys with real key presses | both | verified | F7 toggled god mode (true, false, true), F8 the status panel, F9 the combat HUD, F6 the damage meter; second press switched them back. | |
| Settings round trip (all 24 mods of the group: 307 settings) | both | verified | Each setting set to another legal value, read back, reset to the default, an absurdly large number clamped to its maximum: 307 set, 0 failures (32 and 64-bit). Settings with a visible effect were checked in the rows below. | A setting that is only read and never used would pass this test: the per-mod rows say which settings were seen to act. |

### chaos, bossevents, runmods, waves

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| chaos: the 7 modifiers | both | verified | Health 0.63: Glass Cannons 0.315 and damage 0.6, Iron Horde 1.26, Pushovers 0.315, Sprint speed 809.5 to 1214.3, swaps (Ogre Stampede, Orc Uprising, Dark Elf Ambush) flagged; all return to 0.63 / 0.3 / 809.5 (exact). | Swapped enemies in a wave were verified in earlier rounds and in the boss-rush test; not re-run per modifier. |
| chaos: settings `health_high`, `health_low`, `damage_high`, `sprint` | both | verified | 3 gives 1.89; 0.2 gives 0.126; 4 gives damage 1.2; 2.5 gives speed 2023.8. | |
| chaos: `on`, `off`, `now`, clearing | both | broken-fixed | See bug 8. | |
| bossevents: Boss Rush | both | verified | Ogre health 14978 to 22467 (x1.5), size 1.25, damage factor 0.3 to 0.375, 6 enemies swapped, then back to 0.3 and an empty ForgeMult list at the wave end. | |
| bossevents: Elite wave, Double boss | both | verified | Elite: 63 to 189 health (x3 with `elite_health 3`), size 1.3. Double boss: 2 orcs of 2210 health (442 x 5), size 2.0 (settings `boss_health 5`, `boss_scale 2`, `boss_enemy Orc`). | Mini boss and `final_boss` not re-run this round (earlier rounds). |
| bossevents: `boss off` clears | both | broken-fixed | See bug 9. | |
| runmods: the modifiers and their numbers | both | verified | Iron Skin 0.63 to 1.1025, Brittle Foes 0.378, Moon Boots gravity -1350 to -540, Swarm 1.0 to 1.5, Lucky Drops quality 0.8528 to 1.2792, Glass Cannon damage factor 0.6; each removed exactly. Dealt damage: 100 became 300 (Glass Cannon x Heavy Hitter) and 150 (Heavy Hitter). Vampiric Kills: health 100 to 114 (4 % of 352). | Volatile (explosion), Hyper Horde (speed), Elite Hunters were not re-run (earlier rounds, 32-bit). |
| runmods: draft, pick, daily, hardcore, endless | both | verified | Draft of 3 offered and `runmods pick 2` took Glass Cannon / Volatile; daily set "Vampiric Kills, Volatile, Hyper Horde" stable; hardcore (mark only): hero death gave "Run FAILED (hardcore)" and the summary; endless on a 3-wave level: `wave 3/4` then `4/5`. | Endless scaling numbers and hardcore "game over" screen were verified in earlier rounds; not repeated. |
| runmods: `status` prints the usage line after the status | 32 | verified (cosmetic) | "usage: runmods on|off|..." follows every `status`. | Left as is. |
| waves: `list`, `check`, `plan`, `load`, `stop` | both | verified | 3-wave script `qa1`: valid, plan printed. | |
| waves: playing a script | both | verified | Wave 2: 2 ogres of 29956 health (14978 x 2), size 1.3, damage factor 0.6 (0.3 x 2); wave 3: 3 skeletons with `ExtraMovementSpeedMultiplier` 1.5 (ground speed 418.5); after each wave the damage factor was 0.3 again; the final wave was cleared and the progress mod fired the level victory. | A script loaded while a wave is already set up starts with the next wave (wave 1 played normally, as documented). `buildSeconds` (`use_build`) not run. |

### loot, lootfilter

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| loot: `drop`, `upgrade`, `reroll`, `junk`, `junk ... sell` | both | verified | `drop rare weapon 3`: +3 items; `upgrade last 5`: level 1 to 6 (max 22 / 23); `reroll last`: rating re-rolled; `junk 200`: listed 2; `junk 200 sell`: box 15 to 13, locked items 5 to 5. | |
| loot: `build list` | both | verified | "no builds yet" message. | `build <name>` needs a build file from the tool: not run this round (earlier 64-bit round). |
| lootfilter: judge, preview, apply, `dry off`, keep rules, lock | both | verified | 24 items: preview "would sell 5, kept 7"; `apply` with preview on: box 24 to 24; `dry off` then `apply`: 24 to 19, "locked 5 to 12" (`lock_keep`); the 5 locked items of the save untouched; pets not sold (`sell_pet` off). | |
| lootfilter: drop markers | both | broken-fixed | See bug 4. | Beam and label drawing was last seen in an earlier round; not re-screenshotted this round. |
| lootfilter: loot goblin | both | broken-fixed | See bug 5. Goblin: health 252 (63 x 4), size 1.3, golden. | In the 64-bit game the health buff arrived later than 2 s after a goblin made from the bridge (a normal spawn comes from a timer). |
| lootfilter: item box editor search / compare | - | not verifiable | The box editor page was entered; its rows were not exercised this round (earlier round did). | |

### damagemeter, combathud, hostpanel

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| damagemeter: damage, overkill, kills, scope, reset | both | broken-fixed | Bug 1. After the fix: a 100 hit counts 100; a 99999 hit on a 63-health goblin counts 63 (overkill trimmed); 5 kobolds, 5 kills, 715 damage. Wave summary panel and "Victory 61.7K damage" table seen in screenshots; hotkey F6 hid / showed it. | DPS stays 0 for hits made within one frame (rolling window). |
| damagemeter: multiplayer rows | - | not verifiable | Players are now keyed by name instead of the shared path; only the single-player path was run. | |
| combathud: bars, names, count and range settings | both | broken-fixed | Bugs 2 and 3. 8 tracked of 8 alive; `bars_n=3` gives 3; `bars_range=300` gives 0 (enemies had walked away); `bars=false` gives 0. Bars (Orc, Goblin with green health) on the enemies in a 64-bit screenshot. | |
| combathud: wave preview, mana bar, cooldowns | both | verified | "Next: wave 1/3 Goblin 38 % Spider 29 % ..." and "Mana 3000 / 3000, Shield Bash ready, Divine Judgement 4.5 s" in screenshots. | Boss banner and timer: not re-run this round (earlier round). |
| hostpanel: `host`, `diff`, `vote`, `say`, `kick`, `ready`, `score`, `mvp`, `push` | both | verified (single player) | `host diff 3`: health 0.63 to 1.2305 (x1.25^3), damage 0.3 to 0.4563 (x1.15^3), back to 0.63 / 0.3 at `host diff 0`; vote passed alone; `kick nobody`: "no such player"; push built 59 settings in 9 lines; scoreboard "Aliz 442 dmg, 1 kills". | Players other than yourself: not verifiable (one instance); earlier two-window round covers join, the difficulty byte not replicating, settings push arriving. |

### layout, blueprint

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| layout: `save`, `list`, `load` | both | verified | Two defenses (Obelisk, Holy Cannon) saved; `load` built two at the saved positions and yaws (32: -136,1993 yaw 32768 and 74,1871 yaw 16384; 64: 10,1280 both). | Loading onto defenses that are still standing builds a second set on top (the game allows overlapping placements); sell or load into an empty level. Upgrade levels are not restored (documented). |
| blueprint: `save`, `cost`, `info`, `list`, `place here rot= mirror` | both | verified | `cost`: 170 mana, 10 units, "you could build the first 0 of 2" with 90 mana. 32: hero at -66,1871, `rot=90 mirror` built at (-66,1731) yaw 32768 and (-187,1941) yaw 16384: exactly the mirror (x flipped), rotation by 90 degrees of the saved offsets (+140,0) and (-70,+122) and of their yaws. 64: `rot=180` built at -270,1280 (offset -140) with yaw +32768. | |

### The whole set together, cost, fail-safe

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| All 46 mods loaded in one game, no log errors | both | verified | "Mods: 46 loaded, 142 hook(s), 49 command(s), 3 per-frame" at every start; no Lua error in 5 logs; in-game self-test 14 PASS 0 FAIL 1 WARN (the known frame-cost warning) on 64-bit, 32-bit after the final loader (792 settings of 41 mods, 29 menu pages, 271 rows). | |
| Interaction chaos x bossevents x runmods x waves x hostpanel | both | verified | Factors multiply and restore exactly: ForgeMult 2 x 3 = 3.78 on 0.63; Boss Rush 0.375 and wave-script 0.6 and host difficulty x1.25^3 each returned to the game's own 0.63 / 0.3; ForgeMult list empty after each wave. | |
| Per-frame cost (perfprobe, ms per frame, 16.2 ms frames) | 32 | measured | combathud 1.0 to 1.6, hud 0.45 to 0.65, minimap 0.4, forgemenu (open) 0.8, damagemeter 0.03 (0.5 in combat), lootfilter 0.1 to 0.3, heroprofiles / maps / perks about 0.1; all mods 1.8 to 3.9 ms. | The self-test warns above 4.0 ms. The panels are expensive because each canvas call costs about 50 microseconds. |
| Per-frame cost | 64 | measured | combathud 0.8, hud 0.6, lootfilter 0.3, maps 0.16, heroprofiles 0.15; all mods about 2.1 ms. | |
| Fail-safe: a broken call does not take the game down | both | verified | A runaway loop of `Console.InputKey` calls is stopped after 1 s ("the mod ran too long (stopped)") and the game keeps answering (bug 11); bad commands, unknown names and refused placements all answered with a log line. | |
| Unloading / disabling restores state | both | verified for the rows above | chaos, bossevents, runmods, host difficulty, hero profiles and ForgeMult all restore exactly (numbers in the rows). godmode, glowunlock, skipmovies, hud, combathud, lootfilter only switch behaviour (nothing to put back). | `forge reload` while a level was running (hot reload on every file save) happened many times in this round without a crash. |

## Not verified in this round
- Multiplayer behaviour of every mod in the group (one game instance only).
- `glowunlock` and `skipmovies` with their setting switched off; `EmeraldCity` and `Frostdale` maps; map mode words (survival, pure, mix, mayhem, hardcore).
- `runmods` Volatile, Hyper Horde, Elite Hunters, the hardcore "Game Over" screen and endless scaling numbers (verified in earlier rounds, not repeated); bossevents Mini boss and `final_boss`.
- `loot build <name>` (needs the tool to send a build), the item box editor rows, the loot marker beam and label (not re-screenshotted), the combat HUD boss banner.
- Menu mouse and theme on the 64-bit game; rebinding the menu's own keys.
- Other mods that identify objects by `path()` (perks `heroPath`, customheroes, effoverlay, spectate, minimap, replay, itemsorter, friends, blueprint / layout owner checks) were not audited here; the same "all objects of a class share one path" trap applies to them wherever two objects of one class must be told apart.

---

# Feature matrix: group 2, progression, content and infrastructure mods

QA round of 2026-12-15 (late evening). Real game on this PC: 32-bit game (full run of commands, hooks, numbers) and 64-bit game (the same fixes and a command sweep). All 46 mods were loaded together in both sessions. Numbers come from the game's own objects (`forge.get` / `forge.call` through the test bridge), `forge.log` and the in-game self-test. Level used: The Deeper Well and Royal Gardens (32-bit), The Deeper Well (64-bit), single player, one game instance.
Mods covered: perks, achievements, roguelike, challenges (and `pity`), customenemies, customheroes, pvpscore, spectate, friends, itemsorter, shoppinglist, effoverlay, minimap, heroswap, resume, perfprobe, replay, crashguard, selftest, forgejoin, dashboard, forgeprogress, commondefs (a library with no commands and no settings). Mods are byte-identical in `Win32\ForgeMods\mods` and `Win64\ForgeMods\mods` (`Win32` also holds the old `trace.lua.off`, not a mod).

Honest limits of this round: no screenshots were taken and no real key presses were sent (the menu pages of this group were only built and walked by the self-test: 29 pages, 269 to 272 rows, no error); the visible effect of a setting was checked for a sample of settings (rows below say which), not for all 492; nothing was run with a second player.

## Bugs found and fixed in this round

| # | Mod | Bug (what the game showed) | Fix |
|---|---|---|---|
| 1 | `perks` | **The defense health perk (Fortification) flickered.** Remembered bases were keyed by `obj:path()`, which is the same text for every defense of one kind. With 2 defenses the maximum health was 375 (stock) in 19 of 80 samples at 0.25 s. The game also rewrites every defense's `MaxHealth` every 3 s (the hero's stat update) and each defense again about every 5 s (`DunDefTower.UpdateCachedHeroModifieres`). The hero checks (`heroPath`, `pcPath`: "is this my hero / my damage") compared paths too, so in multiplayer every player's hero of one class would have counted as the local one (armor perk on a teammate, your damage perk on theirs). | Keys and comparisons by `obj:id()`; a hook after `DunDefTower.UpdateCachedHeroModifieres` puts the bonus back at once and adopts defenses built before the file was loaded. Re-run: 4 defenses, 120 samples at 0.25 s, no change after the first sample (64-bit); 3 defenses built after the reload, 66 of 80 samples steady at the end (the first 14 were while they were being built; 32-bit, before the adopt hook was added). `perks off`: 375 for all, `perks on`: 450. |
| 2 | `customheroes` | **A hero variant was lost after a respawn** (same path trap as `heroprofiles` in group 1): `tank` gave size 1.375, after `spec go confirm` + `spec respawn` the new pawn was 1.25 for good (health maximum 528 stayed, it comes from `perks`). | Pawn identity and the remembered size by `pawn:id()`. Re-run: killed and respawned (new pawn id), size 1.375 again within 1.5 s (32 and 64-bit); the old file reproduced the 1.25 on the same steps. `ch off`: 1.25, health 352. |
| 3 | `dashboard`, `forgemenu` (Run speed), `chaos` (Sprint) | **Hero speed set through `GroundSpeed` was undone by the game within 0.28 s** (`Dashboard.command("speed", 2)`: 1619 at once, 810 at the next sample, for ever). The game recomputes `GroundSpeed` from its multipliers. The group 1 row for Sprint read the value right after setting it. | The factor goes on `AdditionalSpeedMultiplier` (then `UpdateSpeed`) and is divided out again. Re-run: `speed 3` gives 2429 for 8 s, `speed 1` back to 810; `chaos 6` (Sprint) 1214 for 4 s, `chaos off` 809.5 (32-bit); dashboard speed 1619 / 810 and Sprint 1214 / 810 (64-bit). |
| 4 | `loot` + `forgeprogress` | **Items made by `drop` (and the dashboard's `give`) counted as real drops**: a `drop legendary` command unlocked "Legendary Luck" (title "the Lucky"), "Epic Find", "Something Shiny" and reset the pity timer. | `Loot.making` is set while the loot mod creates an item; `forgeprogress` skips those. Re-run: pity count and the run's drop list unchanged after `drop legendary weapon 2` (32 and 64-bit). Achievements already unlocked by the test were restored with the data files. |
| 5 | `crashguard` | `crashguard disable <anything>` accepted a name that is no mod and wrote it to `crashguard.json` (history: "nosuchmod switched off"). | The name must be a loaded mod. Re-run: "there is no loaded mod called nosuchmod", nothing written (32 and 64-bit). |
| 6 | `spectate`, `friends`, `replay`, `effoverlay` | **Controller / pawn identity by `path()`** (all controllers of the game share one path, as all enemies and defenses of a class do): in multiplayer `spectate` would have found no teammate to watch (everyone looks like "me"), `friends` would have taken everyone for the local player, `replay` would have named every player after the first one it saw, `effoverlay` "only my own defenses" would have shown everybody's. | Compared by `obj:id()`. **Not reproduced as a failure** (one player only): found by reading the code after bug 1; single player re-run shows no change (`eff report`: 5 own defenses, owner matched; `friends add / fav / note / forget`; `replay new / save / list`; `spec` commands). |

## Matrix

"32" = 32-bit game, "64" = 64-bit game, "both" = identical result on both. Status words as in group 1: **verified**, **partially**, **broken-fixed**, **not verifiable**.

### Settings, all mods together

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| Settings round trip: every declared setting of the 20 mods that declare any (492: achievements 17, challenges 31, crashguard 5, customenemies 73, customheroes 70, effoverlay 20, forgejoin 7, forgeprogress 8, friends 12, heroswap 4, itemsorter 16, minimap 23, perfprobe 8, perks 53, pvpscore 31, replay 11, resume 8, roguelike 65, selftest 8, shoppinglist 10, spectate 12) | both | verified | Each set to another legal value (bool flipped, number stepped, choice changed, text), read back, an absurd number clamped to its maximum, reset to the default: 492 set, 0 failures (32 and 64-bit). The self-test also reads all 792 declared settings of the 41 declaring mods "in range". | `dashboard`, `commondefs`, `forgemult` declare nothing. A setting that is only read and never used would pass; the rows below say which ones were seen to act. |
| Every mod with an `enabled` setting off, then on again | both | verified | 17 mods (perks, achievements, roguelike, challenges, customenemies, customheroes, pvpscore, spectate, friends, itemsorter, heroswap, resume, perfprobe, replay, crashguard, forgejoin, forgeprogress) off for 1.2 s, on again: no Lua error recorded (0 new entries in `forge.perf.errors`). | `shoppinglist`, `effoverlay`, `minimap` have no `enabled` setting (their own on / off lives in the commands). |
| All 46 mods loaded together; no Lua error in the logs | both | verified | "Mods: 46 loaded, 142 hook(s), 49 command(s), 3 per-frame" at both starts; 0 hits for `attempt to`, `stack traceback`, `ran too long` in the 64-bit log; 32-bit log: one `ran too long` (see selftest row). | |

### perks, achievements, challenges, pity, roguelike, forgeprogress

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| perks: `status`, `list`, `buy`, `award` (needs `allow_award`), `respec`, `on`, `off` | both | verified | `award 100`, bought Might x3, Siege Craft x3, Fortification x1 (points 100 to 86). `perks status`: dmg 1.09, tdmg 1.09, thp 1.20. | `respec` was not re-run (earlier round). |
| perks: damage perk, settings `dmg_per`, `cap_dmg`, `dmg_on`, `enabled` | 32 | verified | A forced hit of 100 on an Ogre: 109. `dmg_per 0.1`: 130. `cap_dmg 1.15`: 115. `dmg_on false`: 100. `enabled false`: 100, back on: 109. A hit with no instigator: 1000 stayed 1000. | Hero health, mana, speed, regeneration, armor, luck perks: not re-run this round (earlier round has the numbers). |
| perks: defense health (`thp`, `thp_per`, `cap_thp`) | both | broken-fixed | Bug 1. 375 to 450 on every defense, `perks off` 375, `perks on` 450. | Defense damage perk (`tdmg`): not re-run (no defense hit forced this round). |
| achievements: `ach`, `ach list [done|todo|word]`, `ach title [name|none|next|list]`, `ach toast` | both | verified | 43 listed, counters from real events ("Builder 5/10" after 5 defenses built through the build ability, "Apprentice" unlocked after 10 perk points spent), title commands answer sensibly ("you do not own a title like ..."). | `ach reset confirm` not run. The toast was not screenshotted this round. |
| achievements: drops made by `drop` counted | both | broken-fixed | Bug 4. | |
| challenges: `status`, `daily`, `weekly`, `history`, `test daily|weekly <n>`, `arm`, `disarm` | both | verified | Today's daily (seed D20261215: lowgrav, "Win a level on Medium or harder without a hero death"), weekly (W2972: explode + elite), `test weekly 2` / `test daily 3` give other, stable sets. `arm` started a run with a draft (3 modifiers offered) and `disarm` released it. | A challenge was not completed in this round (done in an earlier round). |
| pity: `status`, `on`, `off`, `reset`, `set <n>` | both | verified | `set 2`: "2 misses in a row, quality bonus +2 %, guaranteed rare drop in 28 more misses"; `reset`: 0; `off` / `on` answered. | The guaranteed drop itself: earlier round. |
| roguelike: `rogue`, `new [seed|daily]`, `map`, `boons`, `go n`, `status`, `retry`, `abandon [confirm]` | both | verified | `new 12345`: 7 columns, boss The Summit, same map on every run of the seed; `go 1` loaded Royal Gardens (easy, 4 waves, elite node, modifier "explode" announced); `retry` reloaded it; `abandon` asks twice, `abandon confirm` ended the run ("0 cleared nodes"). `new daily` seed 20261215. 16 boons listed. 64-bit: `new 777`, map, abandon. | A full run to the boss, `buy`, `rest`, `leave`, `resume`: earlier round, not repeated. |
| forgeprogress: `progress`, `progress end`, run events | both | verified | "progress: CAMPRG on easy, wave 3/4, cleared 0, kills 0, hero deaths 0, defenses 0, drops none, running". After a hot reload it adopts the running level ("counts start from now"). | The forced victory for shortened levels: earlier round. |

### customenemies, customheroes, pvpscore, spectate, friends

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| customenemies: `ce`, `list`, `info`, `status`, `spawn <name> [n]`, `kill`, `variants on|off`, `example`, `reload`, `new`, `delete` | both | verified | 6 built-in definitions; `ce spawn brute 2` "spawned 2 x Brute (Orc, health x2.5)"; `ce kill` hit 2; `ce example` wrote `bosses\warlord.lua`, `ce reload` "loaded 7 definition(s)"; `ce new` / `ce delete` wrote and removed a file. 64-bit: `spawn scout 2`, `kill`, `example`, `reload`. | Boss phases, damage numbers, shield, bar: earlier round (same code, not touched). |
| customheroes: `ch list`, `use`, `off`, `status`, `info`, `reload` | both | broken-fixed | Bug 2. `ch use tank`: health 352 to 528 (x1.5), size 1.25 to 1.375, speed 810 to 729 (64-bit), damage taken x0.85, effective perks composed (damage x0.98 with the Might perk on top). `ch off`: 1.25, 352, 810. | Cooldown profiles (`sprinter`, `battery`): not re-run. |
| pvpscore: `pvp` | both | verified | After forced hits: "Aliz score 5.4 damage 4843 (100 %) kills 0 biggest 1090", solo grade D, target 200; `pvp reset` clears. | Victory stat card and best-score file: earlier round. |
| spectate: `spec next|free|follow|best|off|respawn|go confirm`, setting `allow_suicide` | both | verified (alone) | With a living hero every command answers "your hero is alive"; `spec go confirm` (with `allow_suicide`) killed the hero, "your hero is down / free camera on" logged, `spec respawn` brought it back (new pawn id). | Watching a real teammate: not verifiable here (one player). The mod also logs "your hero is down" / "free camera on" for a moment while a level is loading (before the new hero exists); the camera is normal again once the level runs. Harmless, not changed. |
| friends: `friends`, `add`, `fav`, `unfav`, `note`, `list`, `search`, `sort`, `recent`, `forget`, `now`, `clear confirm` | both | verified (alone) | Add, favourite, note ("hello there"), list, search, sort name, recent, unfav, forget all answered and the list ended empty. | Real players coming and going: not verifiable here. `clear confirm` not run. |

### itemsorter, shoppinglist, effoverlay, minimap, heroswap, resume

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| itemsorter: `list`, `presets`, `preview`, `sort [preset]`, `undo`, `fav`, `unfav`, `tag`, `untag`, `status`, `clean` | 32 | verified | Box of 13 (5 locked): `sort quality` moved 7 items, the 5 locked ones stayed at 1 to 5, order legendary, epic, epic, epic, rare, rare, junk ...; `undo` restored the old order exactly. 64-bit: `status`, `list`. | `untag` on an item that has no tag reports "1 item(s) changed" (cosmetic, left). `tag` takes only keep / sell / trade / build / gift. |
| shoppinglist: `shop add|list|remove|clear|check|missions|why|go|observed|reload` | both | verified | Drop table 101 entries and 142 missions read; `shop add sword rare+` matched 19 entries; `missions 3` ranked three bonus missions (quality 2.80, 16.5 % per drop); `why 1` listed the entries with weight and needed quality; `check` finds a wanted item in the box (64-bit: "1 of 1 wants are in your item box"). | `shop go` (loads a mission) not run this round. |
| effoverlay: `eff`, `eff report`, on / off | 32 | verified | 5 Holy Cannons: mana 200 (40 each), damage 0 (nothing hit them). `own_only` compares owners by id now (bug 6). | Real fire and the on-screen panel: earlier round. |
| minimap: `minimap`, on / off | both | partially | Commands answered; cost 0.30 to 0.33 ms per frame, 8 draw calls. | No screenshot this round. |
| heroswap: list, choose, `heroswap <n>` | both | partially | One hero in the save: "Aliz level 10 Guardian", choice stored, "the level running now is not changed". | `heroswap now` and two heroes: earlier round (needs a second hero in the save). `heroswap off` is not a command (the usage only lists hero numbers). |
| resume: `resume`, `resume list`, `resume <n>` | 32 | verified | Two remembered missions with hero and difficulty; `resume` loaded The Deeper Well again. | |

### perfprobe, replay, crashguard, selftest, forgejoin, dashboard, commondefs

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| perfprobe: `perf`, `all`, `history`, `reset`, `on|off`, `file`, `warn` | both | verified | Table of every mod with average, maximum, hooks, calls, draw calls, errors; `perf history`: "93 samples, average 4.428 ms, worst 31.781 ms"; `bridge\perf.json` written. | |
| Per-frame cost of this group (perfprobe, ms per frame, frames of 16 to 19 ms) | 32 | measured | pvpscore 0.02, spectate 0.01, selftest 0.005, effoverlay 0.004, dashboard 0.002, customenemies 0.002, achievements 0.002, roguelike 0.001, friends / itemsorter / replay / forgejoin / resume / heroswap / challenges / shoppinglist about 0, minimap 0.30 to 0.33, customheroes 0.21 average, perks 0.44 average (both include one 10 to 15 ms maximum in the window that also contained a level load). All mods together 3.5 to 5.7 ms in the busy window (hud 1.0 to 1.2, combathud 1.0, runmods 1.0 to 1.9 with a draft open, lootfilter 0.5). | The periodic 10 to 15 ms maxima of perks, customheroes, heroprofiles, maps, lootfilter were not traced to one cause (a level load was in the window); worth a look if hitching is reported. |
| Per-frame cost | 64 | measured | All mods 3.86 ms in the self-test (frame 16.4 ms): combathud 0.83; this group about 0.02 ms in total; infrastructure mods 0.022 ms. | |
| replay: `replay`, `new`, `save`, `list`, `on`, `off` | both | verified | A recording per level (5 events, 31 s, Royal Gardens), `save` wrote `replays\<id>.json`, `list` shows sizes; players named by object id (bug 6). | Reading a file back in the tool: earlier round. |
| crashguard: `crashguard`, `history`, `disable`, `restore` | both | broken-fixed | Bug 5. `restore all` released the mod and reloaded all 46 mods with no error. | A real crash: earlier round. |
| selftest | 64 | verified | 14 PASS, 0 FAIL, 1 WARN (per-frame cost 3.86 ms of 4.0, frame 16.4 ms), 29 menu pages, 272 rows, 792 settings in range. | |
| selftest | 32 | partially | Final run: 14 PASS, 1 FAIL: "per-frame cost: all mods 6.79 ms (limit 4.0)" with a run-modifier draft open (runmods 2.4 ms) and 7 defenses standing; an earlier run in a quiet level: 14 PASS, 1 FAIL at 5.22 ms, then 3.67 ms in `perf`. One run during a level load FAILED "Forge menu - Perks row 2 ... the mod ran too long (stopped)" (a stalled frame, the same check passed 3 times afterwards). | The cost check fails when the busy moment is sampled; it is a warning that was promoted to a failure above its limit. Left as is, reported. |
| forgejoin: `forgehost`, `forgejoin last`, `forgejoin` usage | both | partially | `forgehost`: "mode: none, map DD_Lev_02, difficulty Easy; net driver: ip (UDP, host port 7777); mod set unknown (modset.json not found ...)", `mp.json` written; `forgejoin last`: "no earlier join target". | Joining another game: not verifiable (one instance). |
| dashboard: `dashboard` status, `Dashboard.arm`, `Dashboard.command` | both | broken-fixed | Bug 3 (speed). The command lists 17 controls and the live status line (wave, enemies, hero, mana, fps). `dashboard arm` is not a console command (the tool arms it through the bridge: `Dashboard.arm(15)` answered "armed 15"). | The other 16 controls: earlier round. |
| commondefs | both | verified | Loaded, no error; "20 helper tables" in the self-test. | Library only. |

## Not verified in this round
- Anything that needs a second player: spectating a teammate, `friends` with real people, `forgejoin` to another game, `pvpscore` with several players, `effoverlay` own-only with two owners, the identity fixes of bugs 1 and 6 in a real multiplayer game.
- Real key presses and the mouse in the menu pages of this group, and screenshots (toasts, minimap, custom-enemy bar, efficiency panel). Only the self-test built the pages.
- The visible effect of most of the 492 settings (they were set, read back, clamped and reset; the sample in the rows above was seen to act).
- A full roguelike run, a completed challenge, the guaranteed pity drop, boss phases of custom enemies and `heroswap now` with two heroes (all done in earlier rounds, no code of theirs changed here except the lines in the bug table).
- Hero health, mana, speed, regeneration and armor perks and `respec` with new numbers; defense damage perk with a forced hit.
- The 10 to 15 ms maxima in `perf` of several mods (cause not found).

# Feature matrix: group 3, the 0.6.0 additions (levels, background mode, pets, scripted maps, custom assets)

Rounds of 2026-12-15 (night) and the final review. Evidence is in `research/limits/*.md`, `research/assets/05-ingame-results.md`, `research/multiplayer/NOTES.md` and `CHANGELOG.md`. Status words as above. Only what was actually run is marked verified.

| Feature | Build | Status | Evidence | Not covered |
|---|---|---|---|---|
| `levels.lua`: `Levels.define`, `levels load / stop / list / reload / status`, loader file area `levels` | both | verified | Final review: both builds loaded all 47 mods, `Levels.define`, `load` and `stop` worked (one prop spawned and removed), no error in `forge.log`. Review fix: a script that names no map no longer stays active after a level change. | Large scripts, scripts that spawn enemies; `levels stop <name>` removes all spawned props, not only that script's. |
| `Background=1` in forge.ini (borderless, game keeps ticking behind other windows) | both | verified | `research/limits/background-tick.md` section 8: no D3DProxyWindow, about 60 ticks/s each with both builds behind a third window for 97 s, ini line restored byte for byte with `Background=0`. In the final review, with Background unset, `bBorderless` stayed False. | The real refused-foreground start-up hang, hosting in the background, minimised borderless, mouse / Alt-Tab regression. |
| damage meter pets: `pets` (fold / split / off), `col_pet`, pet damage and kills | 64 | verified | `research/limits/pets.md` section 10: projectile and melee pet hits attributed to the hero, pet row split, trap plus pet separated, 0.111 ms per hit. A pet only works when the hero meets its level requirement. | 32-bit, summoned allies, owner dying, two heroes in multiplayer, `Melee_TowerScaling`. |
| `maps`: scripted levels finish when the boss dies (`scripted_victory`) | 32 | verified | CrystalArea1 boss fight ends with `FinishArea1` and `DoLevelVictory` (`research/limits/frostdale.md`). | 64-bit. |
| Patched Frostdale copy (`patchmap.js`, `map FG_Frostdale`) | both | partially | Plays: hero spawns, scripted enemies arrive (`research/limits/frostdale.md` sections 7 and 8; 64-bit added 2026-12-16). Every load shows a modal "official map" box that must be clicked (done by `tests/smoke/dialog.ps1`). `map Frostdale` redirects only with the setting "map Frostdale uses FG_Frostdale" (default off): found live that a missing file sends the game to the menu. | 64-bit, the box cannot be removed, the redirect with the setting on after the review fix. |
| Custom assets: StaticMesh (hull / none collision), DXT and uncompressed textures, MIC over unlit parent, OBJ round trip | 64 | verified | `research/assets/05-ingame-results.md`: meshes drawn, collision stops the hero about 75 units before a face, textures read back as written. Raw `KBoxElem` collision failed in the game and was replaced by a hull (fixed, re-run). | 32-bit, lit-parent reaction to light, translucency (opaque only), SkeletalMesh, sound, loose-package import, normal maps. |
| Multiplayer on loopback (`forge.netdriver("ip")`, `forgejoin`, Easy connect tunnel) | 32 host, 64 client | verified | `research/multiplayer/NOTES.md`: UDP 7777 bound, two controllers, client in the host's tavern. | A real network, more than two players, whole missions, a 64-bit host. |
| Starter package 2.0 (47 mods), `packages/index.json`, site index | n/a | partially | Built from the files of both builds, read back by the package and workshop tests, `node tests/all.js` 35 suites ok. | Installed by tests into throwaway trees only, never through the Workshop page. |

## In-game menu and HUD polish (2026-12-16)

Round goal: the Forge menu and every on-screen panel of the mods should look and feel finished (one layout grid, readable text, no overlapping panels, smooth open / close, clear editing).
Run in the real game on this PC (32-bit for the full pass, 64-bit for the menu pages, a level with a wave, and a key rebind), screenshots of the game window at 1760 x 990 (full screen) and
1280 x 720 (windowed, through `UDKEngine.ini`; restored afterwards). The offline test `node tests/menu-tests.js` (196 checks per build) covers the logic at four screen sizes.
Before: a 460 px panel with plain text rows ("Name: value" as one string), 0.55 scale footer text, no scroll hints, hard-coded HUD positions (status panel 200, run modifiers 200, efficiency 270,
damage meter 330, run line 330, PvP panel 390 and the minimap at 215 + 1 px under the game's wave panel at 1080p) that overlapped each other, and a message line at a fixed spot over the wave preview.

| Item | Build | Status | What was seen | Not covered |
|---|---|---|---|---|
| Menu look: title bar with icon, breadcrumb, Back / X, section headings, name / value split, ON / OFF pills, `<` `>` steppers, number bars, key caps, chevrons, "1-12 of 31", scroll arrows | both | verified | Screenshots of main, Hero tools, Enemies, Items, Maps, Item box (in a level), Mod settings (list and 3 pages), Key bindings, More, Help, HUD layout and all 29 mod pages at 1760 x 990 (32-bit) and 1280 x 720; main, Damage meter and HUD layout again on 64-bit. | 1920 x 1080 (the desktop here is 1760 x 990): only the layout logic of the test ran at that size. |
| Text legible and inside the panel | 32 | verified | Row text about 13 px at 1280 x 720 and 17 px at 1760 x 990; long names / values end in `...` (the canvas' `TextSize` measures them); the Lua test checks that no drawn text leaves the panel on 64 pages x 4 sizes. | Very small `Text size` / `Menu size` settings were not looked at. |
| Selected row, hover, click flash, hover on Back / X / `<` `>` | 32 | verified | Real mouse: hover moved the highlight (`hover=row`), a click on the bar of "Players shown" set 4 to 2 when dragged to the left end, the wheel scrolled 1 to 3 to 1, right click (key event) went back; real Insert, Num 2, Num 5, Num 0 and arrows. | Controller input (the menu never had any). |
| Colour themes gold / ocean / crimson | 32 | verified | Screenshots of main and a settings page in all three. | The HUD panels in ocean and crimson in a level (the code reads `ForgeMenu.theme()`; seen only in gold). |
| Fade in / out, page slide | 32, 64 | verified | `fadeSlow` (a test knob) stretched the 0.16 s fade to 13 s: the panel was seen half transparent and shifted left, rows seen sliding in; alpha read back 0.73 mid-way. | The real 0.16 s timing by eye. |
| Welcome tip card | 32 | verified | Shown on the first open, dismissed by a menu key (setting `welcome` false afterwards). | The "Show the welcome tip again" row was not pressed (the setting was set by hand). | |
| Help footer with the current key bindings | both | verified | `menu_down` rebound to K: footer shows `[N8][K] Move`, K moves, Num 2 no longer does (64-bit); the Lua test does the same offline. | |
| HUD layout: stack mode, no overlap | both | verified | Level with a wave: next-wave preview, status panel and damage meter stacked in the left column under "Next enemies", mana panel above the hotbar, minimap and PvP panel under the game's wave / units panel, the wave summary card at the top centre (32-bit at 1760 x 990 and 1280 x 720, 64-bit at 1760 x 990). Offline: with every panel on, nothing overlaps from 1280 x 720 up and everything stays out of the game's HUD zones at four sizes. | Efficiency overlay, run line, run modifiers, boss banner, custom boss bar, spectator line and toasts were only seen as boxes on the HUD layout page, not with real data. 1024 x 768 with every panel on at once cannot avoid overlap (the page says so). |
| HUD layout page: preview boxes, shift, size, show, placement, reset | 32 | verified | The page draws a labelled box for every enabled panel at its place and moves the menu to the bottom (screenshot, level at 1760 x 990); on the `hl:` page of the damage meter key events moved the shift to 20 / 30 and the Reset row put it back to 0 / 0 (settings read back); show / placement / size are exercised by the Lua test. | The shifted panel was not looked at in a level. Dragging a box with the mouse does not exist (values only). |
| Per-frame cost | 32 | measured | Menu open: main page 141 canvas calls, about 1.9 ms; a settings page 253 calls, 3 to 6 ms (before the `S.declared()` cache: 11 ms, that call costs 3 ms); closed: 0. `HudLayout.place` is a table walk (not measurable). The status panel has one more tile than before (about 0.25 ms). | The self-test's cost check still FAILs in a busy wave (all mods 5.5 ms against 4.0), as in the earlier rounds. |
| Self-test | 32 | verified | 14 PASS, 1 FAIL (the cost check above); "Forge menu - 29 mod pages, 255 rows" PASS, 847 declared settings of 43 mods in range (45 of them the new `hudlayout` ones). | |

Files: `forgemenu.lua` (rewritten drawing and input, `HudLayout`), `hud`, `damagemeter`, `combathud`, `effoverlay`, `minimap`, `runmods`, `roguelike`, `spectate`, `customenemies`, `achievements`, `pvpscore` (each asks `HudLayout.place`
for its position; `hud` and `roguelike` also draw on the theme colours), `selftest`, `crashguard`, `blueprint`, `layout` (wording). Both builds are byte-identical. The starter package was rebuilt for 0.7.1 (`forge-starter-2.1.forgemod`).

## Whole-product regression (2026-12-16)

Run on this PC with the real game, 32-bit and 64-bit, from the extended smoke test (`Smoke Test.bat`, `node tests/smoke/smoke.js`, options `--pages`, `--pair`, `--boots`; the checks live in `tests/smoke/extended.js`).
Result column: **PASS** = checked by the smoke test or in the browser on 2026-12-16; **NOT TESTED** = still open. Runs: both builds 136 checks passed (147 after the follow-up below), boot scenarios 10 passed (both builds), two-player pair 33 passed (35 after the follow-up); the 20 tool pages were opened against the real game folder (read only) with the game running.

| Feature | 32 | 64 | Regression 2026-12-16 | How |
|---|---|---|---|---|
| Loader, 47 mods, hooks, no mod failed, structs | yes | yes | PASS | `forge.log` summary line, every mod loaded |
| god mode (real damage with an enemy as the source) | yes | yes | PASS | 100 damage: 352 to 352 with god on, drops when off |
| give item, spawn (bad name refused), mana | yes | yes | PASS | box 5 to 6, enemy count +1, mana 4321 |
| chaos / boss events / run modifiers / dashboard multiplier | yes | yes | PASS | product 0.3 x 2.0 x 1.25 x 2 = 1.5, restored |
| wave script (waves.lua) | yes | yes | PASS | file written to `ForgeMods\waves`, loaded in wave 1, the next setup plays 2 to 3 Ogres only, wave ends, stop |
| levels.lua | yes | yes | PASS | script defined through the bridge, one prop spawned, `Levels.stop` removes it (reading `ForgeMods\levels` needs the loader's levels area: not available) |
| perks | yes | yes | PASS | award, buy (bonus 1.00 to 1.03), respec back to 1.00 |
| loot, loot filter | yes | yes | PASS | drop / re-roll / upgrade / junk, judge and grade a legendary |
| minimap | yes | yes | PASS | 9 to 10 markers in a wave level |
| profiler (`perf.json`, Profiler page) | yes | yes | PASS | file fresh with 47 mods; `/api/perf` fresh; page showed the live numbers |
| dashboard (live file, Dashboard page) | yes | yes | PASS | whitelisted commands; `/api/dashboard` fresh; page showed wave, health, mana, enemies |
| replay file | yes | yes | PASS | valid JSON with events; `/api/replays` lists it; Replays page lists it |
| crash guard | yes | yes | PASS (simulated) | a crash report naming a mod, written after killing the game inside its boot window: next start switched `chaos` off, 46 other mods loaded; a real native crash was not provoked |
| safe mode (`SafeMode=1`) | yes | yes | PASS | log says SAFE MODE, 0 mods loaded, no crash report |
| self-test | yes | yes | PASS (2026-12-16 follow-up) | 15 PASS, 0 FAIL. The per-frame cost check used to FAIL (4.1 to 16 ms against the 4.0 limit in a busy wave); after the performance round it reads 0.9 to 1.7 ms (one run warns above 1.5 ms, never fails); the 4.0 limit was kept: the fix is in the code, not in the threshold |
| generated map (mapgen): load, hero stands, enemies at the generated spawns, wave ends | yes | yes | PASS | `DD_FG_Regress` from `server/mapgen/samples/tiny-arena.json`: hero at z 81, 9 enemies, wave ends |
| custom mesh / texture demo map | yes | yes | PASS | `FG_AssetDemo` loads, `FG_Assets_AssetDemo.Cube / Tower / CubeHull` found with `forge.find` |
| multiplayer pair | host | client | PASS | `forgehost start` on the 32-bit host, `ForgeJoin.join("127.0.0.1", 7777)` on the 64-bit client; `mp.json` host (players 2/4) and client (mode client) both sides; the client is refused `spawn`, `chaos now` and `map`; both in a mission, a host enemy exists on the client, after the client leaves the host counts 1 |
| Frostdale variant (`FG_Frostdale`) | yes | yes | PASS (2026-12-16 follow-up) | smoke test `--frostdale`: 6 checks per build (box clicked, `GameInfo_Delivery` + hero, scripted events + enemies, forced victory, `forgeleave`); the level has no boss |
| Tool: 20 pages (nav list) | - | - | PASS | every page opened against the real server and game folder: no console error, shared navigation, no `undefined` / `NaN` text; Profiler and Dashboard with live data |

Bugs found and fixed in this round: (1) the Profiler page looked for `perf.lua` and always said the profiler mod was not installed (the shipped mod is `perfprobe.lua`): `server/ext/perf.js`, `web/perf-page.js`, test updated; (2) the smoke test itself: it did not stop the wave, so the crystal fell after about 30 s and every later damage check silently did nothing (game over), a first `LoadMission` was sometimes ignored by the title screen (now asked again after 40 s), `forge.log` leftovers (`data`, `replays`, `waves`, `crashguard.json`) were not restored.
Observed in that round, status after the follow-up of the same day (below): the "mod ran too long" with two windows: **fixed** (cause below); `ClientTravel("MenuLevel")` ignored the first time: **not reproduced in two pair runs, a helper makes it reliable** (below); the self-test cost check: **fixed in the code** (below); Frostdale: **tested, box dismissed** (rows above); `docs/ui-polish-report.md` in the sidebar: owned by another worker (docs tests pass: 1590).

## Follow-up round, 2026-12-16 (performance, two windows, leaving, Frostdale)

Measured in the real game, 32 and 64-bit, CAMPDW easy, 30 enemies alive, the whole 47-mod set, 20 samples of `PerfProbe.last()` (one second each, mean ms per frame spent in mod code, frame time 16.7 to 17.6 ms in all runs):

| | before 32 | after 32 | before 64 | after 64 |
|---|---|---|---|---|
| all mods, mean (median, worst sample) | 5.74 (5.51, 7.86) | **1.09** (0.97, 1.99) | 5.22 (5.11, 6.64) | **1.10** (1.04, 1.82) |
| combathud | 2.21 | 0.56 | 1.89 | 0.55 |
| hud | 0.86 | 0.09 | 0.86 | 0.07 |
| minimap | 0.90 | 0.15 | 0.71 | 0.14 |
| damagemeter | 0.46 | 0.14 | 0.36 | 0.13 |
| lootfilter | 0.31 | 0.04 | 0.27 | 0.03 |
| self-test cost check | FAIL (6 to 16 ms in the earlier round) | PASS 0.92 ms (64-bit run) | FAIL 4.12 ms vs 4.0 | PASS 0.92 ms |

(The "before" runs used the loader and the 11 changed mods from before the round, installed again for the measurement; same scenario, same script.)

Causes found, in order of size: (1) `obj:get` / `obj:set` / `forge.call` cost 8 to 14 us each because the check that a handle is alive made six `ReadProcessMemory` calls and every call copied class-name strings and walked the class chain: the loader now reads the object table directly and remembers property and function lookups per class and name (0.5 us per property read, 16 times faster; every HUD mod gains); (2) `forge.all` scans all 240,000 objects (7 to 10 ms) and the helpers of `forgenet.lua` (`mode`, `isHost`, `localPC`, `players`) called it on every call, from per-frame code of several mods (a refresh of the combat HUD cost 4.2 ms, worst 64 ms): now remembered (`ForgeNet.first`, `ForgeNet.controllers`), and the one-second timers of `hud`, `maps`, `levels`, `heroprofiles`, `hostpanel`, `customheroes` and the marker refresh of `lootfilter` use them (about 420 scans in a minute became about 140 with the first, shorter limits of 2 to 3 s, measured; the final limit is 8 s and was not counted again; `perf scans` lists the callers). A per-class memo inside `forge.all` itself gave no measurable gain (the scan is memory bound) and is only kept because it is harmless. Settings and behaviour are unchanged; the self-test limit (4.0 ms) was left as it is.

"The mod ran too long" with two windows: the 0.1 s limit of a hook, command or timer was **wall-clock** time, checked every 20,000 Lua instructions. With two game windows on one PC the game thread is descheduled for 100 ms or more now and then, and a timer that had just made a few `forge.all` calls (7 to 10 ms each; hostpanel's join scan, the maps timers) was stopped for time it did not use. The limit is now **CPU time of the game thread** (a late check looks at the CPU time used and only stops the mod when it used its 0.1 s, or after 20 times the limit in wall time); a runaway loop is still stopped. Verified: two pair runs (32-bit host, 64-bit client, 35 checks each) with the strict check on (the earlier tolerance of "ran too long" in pair runs was removed from the smoke test): no such line in either log. Not shown: a run with a deliberately starved thread.

`ClientTravel("MenuLevel")` ignored the first time: not reproduced (2 runs, the first request always worked). What the old test did: it asked the client to leave straight after the client had joined, and its "both players are in the mission with a hero" check matched the text `nopawn` too (a plain `/pawn/` pattern), so it passed before anybody had a hero; most likely the request came while the join / level load was still in progress and was dropped (**cause not proven**). New: `forgeleave [force]` / `ForgeJoin.leave()` in `forgejoin.lua` sends the request, checks the world after 2.5 s (a fresh scan) and sends it again up to 5 times (from the third also the console `disconnect`); `tests/smoke/extended.js` uses it and the hero check is fixed (`/ pawn$/`: host 2 1 pawn, client 3 1 pawn). In both pair runs the helper needed one request.

Frostdale: the box is a Windows message box (class `#32770`, title "Message", text "Attempted to load official map in a non-official manner", button OK), shown by the game's own native code with the game frozen, so it cannot be answered from Lua; `tests/smoke/dialog.ps1` presses OK with a real mouse click, `smoke.js --frostdale` runs the whole test. Results in `research/limits/frostdale.md` section 8: hero, game type, scripted events, SharkMan enemies, **no boss ever spawns**, victory only forced, both builds.

Runs of this follow-up (one session on this PC): single-window both builds with `--pages --frostdale` **147 checks PASS, 0 FAIL**; pair **35 PASS** (twice); boot scenarios **10 PASS** (both builds); loader offline tests 78 / 84 / 3307 / 43 checks pass; `node tests/all.js` all suites pass except where noted: the Lua logic tests (forgenet, forgejoin, content) needed `ForgeNet.forget()` in their fake `setWorld` (a new world is a new level) and pass now (95 / 93 / 122 checks per build); the three suites that read the real saves (`sync`, `buildlib`, `run-tests`) failed while the saves had been changed by the manual game sessions and pass (85 / 175 / 615) with the original saves restored.

# Feature matrix: group 3, main menu logo (`forgelogo.lua`, `tools/build-logo.js`)

Round of 2026-12-16 (32-bit and 64-bit, one game window at a time, loopback only). The mod is byte-identical in `Win32\ForgeMods\mods` and `Win64\ForgeMods\mods`. Details and the things the game taught: MODDING.md, section "Main menu logo".

## Bugs found and fixed in this round

| Bug | Found how | Fix |
|---|---|---|
| `DynamicLoadObject` crashed the game when the class argument was nil | a wrong class path (`Core.Texture2D`) in the first probe | the class is `Engine.Texture2D`; the mod checks it before the call |
| A package from the texture writer could not be loaded standalone (every load returned nil) | five package variants loaded one by one in the game; only those with every export's ExportFlags = 0 loaded | `build-logo.js` clears ForcedExport on all exports (the object path has the package name twice) |
| The game crashed 29 to 30 seconds after the texture was first drawn | the engine's periodic garbage collection; reproduced in 4 seconds with `WorldInfo.ForceGarbageCollection(false)`, gone with `TimeBetweenPurgingPendingKillObjects` raised, not caused by the format (DXT5, uncompressed, no mips, UI group, streaming flag) or by loading from the render hook | the texture is referenced from the engine (`WeightMapPlaceholderTexture`); setting RF_DisregardForGC on the texture and its package chain did not help |
| The logo covered the hero selection screen and pop-ups | screenshot of `UI_CharacterSelect` | the logo follows the Scaleform scenes (`UI_TitleScreen` / `UI_MainMenu` only) |
| An optional-argument `DrawTile` for the light sweep crashed the game | the first version of the sweep | plain 7-argument `DrawTile` of a narrow UV strip in a pale tint |
| `overlapsMenu` returned true when the test said false (`ok and res or true`) | the logo vanished with the Forge menu open | explicit branches; Lua test added |
| 0.25 ms per frame (world lookup twice a second, one settings read per option per frame) | `perf.json` | the scene list replaces the world lookup, settings are read four times a second: 0.07 to 0.09 ms |

## Matrix

| Feature | Build | Status | Evidence | Notes |
|---|---|---|---|---|
| Logo on the title screen (Press START) and the main menu, top right | both | verified | PrintWindow captures of the game window at 1280x720 and 1783x1003 (32-bit) and 1280x720 (64-bit); a real screen capture of the fullscreen window at 1760x990 (64-bit, 32-bit earlier version); `docs/screenshots/ingame-main-menu.png` is a crop of the 64-bit 1760x990 shot | no overlap with the game's title, buttons or the "Billboard" button at those sizes |
| Texture look: real Texture2D, DXT5, alpha, loaded at run time from `FG_ForgeLogo.upk` | both | verified | `texture loaded 1024x512` in the log; status `tex=true`; 70 to 80 s with the engine's natural collections, forced full and partial collections, a level (The Summit) and back to the menu (`forgeleave`) without a crash | needs the package in `CookedPCConsole` when the game starts |
| Vector look (Canvas boxes and text) | 32 | verified | drawn with the package uninstalled (log "missing: ...") and with `style=vector`; 0.3 ms per frame, 236 canvas calls | the automatic fallback; the 64-bit game ran the Lua logic test only for this look |
| Hidden for other screens | 32, 64 | verified | hero selection (`UI_CharacterSelect`, `UI_HeroSelection`), the billboard pop-up, the game setup dialog: no logo; back on the main menu it returns | options and credits were not opened |
| Fade in, pulse, light sweep; animation off | 32 | verified | captures at 1 s steps; Lua test | the sweep is subtle on gold; seen as a lighter band over the navy plate |
| Settings (10), Mod settings page, Settings page of the tool | 32 | verified | in-game page lists "Defender's Forge logo, 10 settings" (screenshot); the tool's parser (`extractDeclares`) reads all ten, their ranges and options (tests) | changing values: set through `forge.settings.set` (position, scale via the Lua test, position and watermark in the game) |
| Position: top_right, top_center, top_left tried in the game; all seven checked on screen by the Lua test | 32 | verified | top_center overlapped the game's title (as the setting text says); top_left and top_center are hidden while the Forge menu is open (screenshot), top_right stays | the Forge menu panel is at the left |
| Watermark in levels and the tavern | 32 | verified | faint small logo at top centre in The Summit and in the tavern | hidden by the game's own text where they overlap; off by default |
| Package `build`, `install`, `uninstall`, `status` | tool | verified | 54 checks in `tests/logo-tests.js` (scratch tree, refusals while the game runs, foreign files, changed files); install and uninstall also run on the real game folder | not a Workshop package (Lua only) and no button |
| Cost | 32, 64 | measured | `perf.json`: 0.067 (64-bit) to 0.086 (32-bit) ms per frame for the texture look | |

## Not verified in this round
- 1920x1080 on a real screen of that size (this PC's screen is 1760x990; the game clamps a larger window to the screen: 1783x1003). The layout is relative to the screen height and 16:9 gives the same picture as 1760x990. Other aspect ratios (ultrawide, 4:3).
- The 64-bit game with the vector look and with the watermark (the mod is the same file; only the Lua logic test ran on both builds), options and credits screens, the Linux build, languages other than English (scene class names do not depend on the language).
- A fresh install of the tool with only the starter package: `forgelogo.lua` is not in `forge-starter-2.1` yet.
- The engine slot used to keep the texture alive (`WeightMapPlaceholderTexture`) is a terrain texture; a mod that builds terrain would see the logo texture there.
