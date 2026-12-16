# Wave editor

The **Wave editor** page designs how many enemies of which kind come in each wave, how fast they are and how much they hurt, and saves the result in two ways:

* as a **wave script**, a small JSON file that the in-game runner (`waves.lua`) plays; and
* as a **mission**, a new entry in the game's mission list (through the same Missions mechanism as the [Missions page](guide-missions.md)), which only reaches the game when you press **Apply to game**.

> **Note.** Status: the editor, the file format and the checks are built and tested offline. The in-game runner was verified in the 32-bit and 64-bit game on one map (The Summit, 3 waves). Other maps use the same mechanism but were not tried, and some options are marked experimental below.

## Build a wave script

1. Open **Wave editor** in the top bar and press **New script**. Give it a file name (lower case letters, digits, `_` and `-`, up to 40 characters) and a title.
2. Pick the **Base map** (the script only runs on that map unless you switch the runner's `only_map` setting off).
3. Press **Add wave**, or **Auto-fill...** to create all waves from a few options: how many waves, the first enemy type and count, how much each type grows every wave, a boss every N waves.
4. Select a wave to edit it. A wave has a label, a **Boss wave** switch, an optional build time and a list of **enemy groups**. Drop an enemy on the timeline to add a group, or add one in the group list. A group is an enemy type, a count, a start delay, an interval between spawns, a health factor and a size.
5. Under **Difficulty scaling** set curves for health, damage, count and speed (flat, linear, exponential, step or custom points). The page writes the result of each curve into every wave.
6. Fix everything on the **Check** tab: a script with problems is never written.
7. Press **Save script**. With the default setting the script is also copied to `ForgeMods\waves\<name>.json` for the 32-bit and/or 64-bit game (a build without a `ForgeMods` folder is skipped). A replaced file is first copied to `data\wavedit\backups`. Nothing is written while the game runs.

Enemy types are `Goblin`, `Kobold`, `Skeleton`, `Orc`, `DarkElf`, `DarkElfMage`, `DarkElfWarrior`, `Wyvern` and `Ogre`, or `custom:<name>` for an enemy made with the `customenemies` mod. Limits: 1 to 200 waves, at most 24 groups per wave, a group count of 1 to 500, an interval of 0 to 60 seconds.

## Play it in the game

In the game console (F1):

| Command | What it does |
|---|---|
| `waves` | status |
| `waves list` | the scripts found |
| `waves load <name>` | load a script (a script named in the `script` setting loads when the mods load) |
| `waves check <name>` | check it |
| `waves plan <name> [wave]` | print what a wave would spawn |
| `waves stop` | stop playing a script |
| `waves reload` | read the files again |

There is also a **Wave scripts** page in the Forge menu and a list of options in **Mod settings** (switches for counts, timing, health, damage, speed, size and banners, plus multipliers and what happens after the last scripted wave).

How it works, in short: the game gives every spawner a table of enemies for the wave; the runner rewrites those tables right after the game scaled them, splits each group over the map's own spawn points, and keeps the wave's kill target in step so the wave still ends. Health, damage and speed changes go through the shared multiplier helper, so they combine with chaos waves, boss events and run modifiers. The final wave is the number of waves in your script.

## Save it as a mission

**Save mission + script** (or **Add mission**) creates a mission entry cloned from a stock mission with its last wave set to the number of waves. Then press **Apply to game** with the game closed. The page also patches the other `Startup_*.upk` language files it finds, with a setting to switch that off; **Restore** puts every file back from the backups.

## What is not verified

* `buildSeconds` is only written when the experimental setting `use_build` is on. The values were found but what the game does with them was not verified.
* A group's `boss` flag only drives banners.
* Spawn start times and intervals are written into the entries and the game follows them; the spacing was not measured to the second.
* Loading a script while a wave is already set up affects the next wave, not the current one.
* Only The Summit was played with scripted waves; levels with a different spawner layout may behave differently.

The file format in full, with every field and the curve formulas, is in **MODDING.md**, section "Wave scripts and the wave editor". See also [Your first map](tutorial-first-map.md): a generated map reuses its skeleton's waves, so the Wave editor is how you change what comes.
