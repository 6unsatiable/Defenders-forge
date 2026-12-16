# Your first map

You will draw a small arena, check that enemies can reach the crystal, build it into a real map file and load it in the game. It takes about fifteen minutes the first time.

> **Warning.** Maps are the youngest feature. The generator's three sample maps were played in the real game (32-bit and 64-bit): the hero stands on the generated floor, enemies spawn at your spawn points, walk to the crystal and the wave ends. The **editor itself** has not been used together with a running game, so treat your first map as an experiment. Towers can be built anywhere on a generated map, and it has no entry in the game's mission menu: you load it with a console command.

## What you need

* The tool running, and the game **closed** while you build and install.
* The game's own map files: the generator copies the logic (waves, spawners, victory) of a stock map, the *skeleton* (`DD_Entryway_03` by default), and reads it from `UDKGame\CookedPCConsole` without changing it.
* The loader and the `maps` mod installed, so that the `map` console command exists ([Install](install.md)).

## 1. Open the Level editor

Choose **Level editor** in the top bar (`http://localhost:8777/leveledit.html`). On the left, under **Levels**, open the sample **tiny-arena** to see what a finished level looks like, then press **New level**.

## 2. Draw the floor

Choose the **Room** tool (key `R`) and drag a rectangle in the middle of the map. Edges snap to the grid. Make it roughly 12 by 12 cells.

* **Floor** (`B`) paints cell by cell with a brush; hold Shift to erase.
* **Wall** (`E`) removes floor. The generator builds a wall on every floor edge, so cutting floor away is how you make pillars and inner walls.
* **Corridor** (`C`) and **Lane** (`L`) connect rooms; a lane also places paths for flying enemies.
* Ctrl+Z undoes (300 steps) and Ctrl+S saves.

## 3. Place the required points

| Tool | Key | What to do |
|---|---|---|
| **Crystal** | `Y` | Click once near one side of the floor. Required. |
| **Player** | `P` | Click near the crystal. This is where your hero starts. Required. |
| **Spawn** | `S` | Click two or three times on the far side of the floor. Enemies appear here. At least one is required. |

The **Forge** (`G`) and **Chest** (`T`) are optional; without them the generator puts them next to the crystal.

## 4. Read the Check tab

The page checks the level after every change. Orange dashed lines show the path every spawn takes to the crystal. Red hatching is floor nobody can reach. Circles mark problems: red is an error (the build is refused), gold a warning. Open the **Check** tab on the right and fix every error. The usual ones:

* a spawn or the hero start is not connected to the crystal over floor (add floor or a corridor),
* a point is not over floor,
* the level is too big (about 3000 cells is the recommendation, 6000 the limit).

## 5. Name it and set the waves

On the **Level** tab give it a name (1 to 40 letters, digits, spaces, `_` or `-`) and an id; the file will be `DD_<id>.upk`. On the **Waves** tab set **final** (the last wave, 1 to 100). Keep it short for a first try, 3 for example. Which enemies come is decided by the skeleton map and by the [Wave editor](guide-waves.md), not by this editor.

## 6. Build

Press **Build map**. The tool writes `DD_<id>.upk`, a report and the level JSON into `ModTool\data\maps-out` (it never writes into the game folder here), and the **Build** tab shows the validator verdict and the console command to load the map:

```text
map DD_<id> 0 as=CAMPFF waves=3
```

`as=CAMPFF` borrows the settings of the Foundries and Forges mission, `0` is the difficulty and `waves=3` the final wave.

## 7. Install it, then start the game

1. Make sure the game is closed. Press **Install** on the Build tab and confirm. The tool copies exactly this one file into `UDKGame\CookedPCConsole` and records it. It refuses to replace a file it did not install, so a stock map can never be overwritten.
2. **Start the game after installing.** A map file that appears while the game is running is not found: the level silently returns to the menu.
3. In the game press **F1** and type the command from the Build tab.

You should arrive on your floor, with your crystal. When the build phase ends, the enemies come out of your spawn points and walk to the crystal.

To remove the map later use **Remove from game** in the Installed list; it deletes only files it installed.

## If it does not work

* The game drops back to the menu: the file was added while the game was running, or the id in the command is wrong. Close the game, start it again and retype the command.
* The Check tab shows errors: the build is refused until they are gone.
* The floor looks too dark: set **Lighting** on the Level tab to `unlit` (flat colours, always visible) and build again.
* The game's modal message boxes and crashes: see [Troubleshooting](troubleshooting.md) and send `forge.log` with a bug report.

## Where next

* All the options of the editor: [Level editor](level-editor.md). The JSON behind it: [Map file format](maps-schema.md).
* Decide which enemies come in which wave: [Wave editor](guide-waves.md).
* Add your own meshes and textures: [Add your own items and art](tutorial-items-art.md).
