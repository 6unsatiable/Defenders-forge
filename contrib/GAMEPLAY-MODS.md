# Gameplay mods (promoted from contrib)

**Status: promoted on 2026-12-16** after testing in the real game: these eight are live in both builds (copies here stay as the source of the specs; keep them identical). Verified and missing points: top of `docs/feature-matrix.md`. Progress is not counted on a multiplayer client.

Every mod: settings declared with limits, labels and descriptions (`forge.settings.declare`); a console command with `help`; a page in the Forge menu; host authority where it changes the game; everything it changes is restored when it is switched off; no per-frame `forge.all`, handles come from `ForgeNet.first` / `ForgeNet.localPC`; every callback is isolated by the loader. None of them needs `Structs=1`.

| Mod | What it does | Console | Needs | Changes the game? |
|---|---|---|---|---|
| `bounties.lua` | A daily and a weekly bounty board, a pure function of the date (same board for every player): hunt N of an enemy kind, bosses, waves with no defenses, waves with no hero death, a fast wave, reach a wave. Rewards: perk points, a weekly title. HUD tracker. | `bounty`, `bounty week`, `bounty preview <YYYYMMDD>` | forgeprogress; optional perks, achievements | no (reads, pays) |
| `newgameplus.lua` | After a win the next New Game+ level is offered: enemy health and damage grow per level (ForgeMult owner `ngplus`), perk points grow too. The level is kept between games. | `ng`, `ng accept`, `ng set <n>`, `ng rules` | forgemult, forgeprogress, forgenet | host only: yes, restored |
| `bestiary.lua` | Entries for every enemy kind seen: name, health, speed, resistances when the game exposes them, kills. More kills unlock more lines. Hover card over the enemy under the pointer. | `bestiary`, `bestiary <name>`, `bestiary hud` | forgenet | no |
| `arenawaves.lua` | Endless arena on any map: every wave tougher with extra enemies from the game's spawner, a wave time limit with reinforcements, an upgrade pick every few waves (seeded offers). | `arena on`, `arena pick <n>`, `arena preview <wave>` | forgemult, forgeprogress, forgenet; optional perks | host only: yes, restored |
| `towerlab.lua` | Rolling dps, total, share and dps per defense unit for every placed defense; timed benchmark with records; target dummies that stand still and heal. | `lab`, `lab bench`, `lab dummy [n]`, `lab overlay` | forgenet; optional damagemeter | dummies are enemies |
| `lootrain.lua` | A rain of item drops for a few seconds with a rarity table you set, by hand or every few waves. Uses the loot mod's drop function; not counted as real drops by the progression mods. | `rain`, `rain table`, `rain test` | loot, forgenet | host only |
| `heroquests.lua` | A short saga of four quests for each hero class (kills, waves, bosses, defenses, wins, rare drops); points per quest and a title at the end. | `quest`, `quest chain <class>`, `quest class <name>` | forgeprogress; optional perks, achievements | no (reads, pays) |
| `speedrun.lua` | A run clock with a split per cleared wave, bests per level / difficulty / final wave, a ghost (best run or best of every wave), DNF history, export of the bests to the replays folder through `forge.fs`. | `speedrun`, `speedrun splits`, `speedrun export` | forgeprogress | no |

New global tables (needed in `tests/luasim/globals-whitelist.txt`): `Bounties`, `NewGamePlus`, `Bestiary`, `ArenaWaves`, `TowerLab`, `LootRain`, `HeroQuests`, `SpeedRun`.

## Not verified

See the table at the top of `docs/feature-matrix.md`.
