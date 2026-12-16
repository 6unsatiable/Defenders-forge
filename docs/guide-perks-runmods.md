# Perks, run modifiers and modes

A set of bundled mods turns a normal run into something with a goal and choices. They are all ordinary Lua mods in your `mods` folder, so you can switch each one off (`<name>=0` under `[Mods]` in `forge.ini`, or the switch on the **Mods** page), and every option of every one is a [setting](ref-settings.md) in the Forge menu (Insert, **Mod settings**) and on the tool's **Settings** page.

> **Note.** These mods were tested in the game on the 32-bit build, with spot checks on 64-bit. They are written for single player and for the **host** of a game. In multiplayer a client's own perks are not applied: damage and effects on objects are decided on the host. The full list of what was and was not checked is in the [Feature matrix](feature-matrix.md) and the sections of `MODDING.md` named below.

## How they fit together

`forgeprogress.lua` watches the run (wave cleared, boss killed, hero died, item dropped, victory) and tells the others through [run events](ref-events.md#run-events-forgeprogresslua). **Perk points** are the shared currency: you earn them by playing, from achievements, roguelike runs and challenges, and spend them in the perk tree.

| Mod | Console | Forge menu page | What it is |
|---|---|---|---|
| `perks.lua` | `perks` | Perks | A permanent tree of ten perks in three tiers |
| `runmods.lua` | `runmods` | Run mods | Per-run modifiers you draft, plus hardcore, endless and daily modes |
| `roguelike.lua` | `rogue` | Roguelike | A branching run across several missions with boons, shops and a boss |
| `challenges.lua` | `challenge`, `pity` | Challenges | A daily and a weekly challenge, and a drop-quality pity timer |
| `achievements.lua` | `ach` | Achievements | 43 achievements and unlockable titles |

## Perks

Type `perks` for your status, `perks list` for the tree, `perks buy <id>` to buy the next level and `perks respec` (with `confirm`) to take everything back. In the menu, Enter on a row buys.

* Tier 1: **Might** (damage you deal), **Vitality** (hero health), **Wellspring** (mana).
* Tier 2 needs levels in tier 1: **Siege Craft** (defense damage), **Bulwark** (less damage taken), **Recovery** (regeneration), **Fleet Foot** (speed), **Fortune** (item quality).
* Tier 3: **Fortification** (defense health) and **Quick Learner** (more perk points).

Each perk has its own switch, number of levels and bonus per level in the settings, plus global costs and **caps** so that perks and roguelike boons together cannot run away (by default damage x2, health x2, mana x2, damage taken at least x0.5, item quality x1.5, speed x1.3, regeneration 1 percent per second).

Points are earned per cleared wave, per boss, per victory and per number of kills, scaled by difficulty, with a cap per run. The state is saved in `data\perks-state.lua`. Everything a perk changes is a factor on the value the game wrote, put back exactly when you respec or switch perks off.

Not verified: a real built and upgraded defense for the defense-health perk, real tower shots, regeneration numbers, and multiplayer.

## Run modifiers (`runmods`)

When a build phase starts you are offered a few random **modifiers** (three by default); pick one with the draft keys (NumPad 1, 2, 3 by default, rebindable on **Key bindings**), the menu page or `runmods pick 2`. A modifier lasts for the rest of the run. If you pick nothing, one is picked for you when the wave starts.

The eleven modifiers: Volatile (enemies explode when they die), Hyper Horde (faster enemies), Glass Cannon (more damage dealt and taken), Moon Boots (low gravity), Lucky Drops (better item quality), Elite Hunters (golden elites), Vampiric Kills (heal on kill), Iron Skin and Brittle Foes (tougher or weaker enemies), Swarm (more enemies at once) and Heavy Hitter (more damage). Every strength is a setting with a minimum, maximum and step, and each modifier can be forbidden from appearing.

Modes you can switch on: `runmods hardcore on` (the first hero death fails the run), `runmods endless on` (the final wave stays one ahead and enemies grow stronger each wave past it) and `runmods daily on` (a fixed set of modifiers chosen from today's date, so everyone gets the same). At the end of a run a summary panel and log lines show waves, time, kills, deaths and modifiers. `runmods status` and `runmods list` tell you where you are.

Run modifiers multiply with chaos waves, boss events and the Wave editor through one shared helper, so nothing is overwritten and everything is restored exactly. They work for the host only.

## Roguelike runs

`rogue new [seed|daily]` makes a map of nodes: combat, elite, shop, rest and a boss at the end, generated from a seed (the same seed gives the same map). `rogue go <n>` enters a node, `rogue pick <n>` takes a boon, `rogue buy <n>` buys in a shop, `rogue rest life|gold`, `rogue status`, `rogue abandon confirm`. Each node loads a real mission, shortened to a few waves. The run is saved after every change, so you can resume it. Tested in full on 32-bit: a two-column run through combat, rest and boss to "RUN WON". Not tested: multiplayer, a lost node through a real game over, and a restart of the whole game in the middle of a run.

## Challenges and the pity timer

`challenge` shows today's daily and this week's challenge with your progress; they are computed from the date, so they are the same for everyone. The **pity timer** (`pity`) raises the item-quality multiplier a little after every drop below a chosen rarity and resets when you get one of that rarity or better. It cannot change the game's own drop roll; it shifts the quality of later drops.

## Achievements

`ach` lists them, `ach list done|todo` filters, `ach title` picks the title shown with your name. A toast appears when one unlocks. Nothing here changes the game for you; it only keeps count.

## Tips

* Start with **Perks** and **Run mods** only; add the others when you want them.
* If a run feels too hard or too easy, change the numbers in **Mod settings** rather than the code: that is what the settings are for.
* Something odd after a game update? Switch the mods off one by one, as in [Troubleshooting](troubleshooting.md).
