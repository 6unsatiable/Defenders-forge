# Item and hero editor

The main page (`/`) edits the game's data files. It has three columns: the **library** (left), the **3D view**
(middle) and the **property panel** (right).

## Library

* **Search** finds items and packs by name.
* The category chips filter weapons, armour, accessories, pets, heroes and so on.
* Selecting an item loads its properties and its model.

## Property panel

Every property has a labelled control: numbers, sliders, checkboxes, colour pickers and part pickers. Changed
properties are marked, and each has a reset to the original value.

* Text names come from the game's `.INT` localisation files and are edited there.
* Hero colours stay between 0 and 2. The game sends a hero back to the main menu if a colour channel is outside
  that range, so the editor limits it. One-click effects follow the old colour mods: values far above 1 glow.
* Hero changes: costumes, colour presets, health, speed, jump, size, abilities and material (shader) values per class.
  Jump Z, Air Control and Draw Scale are experimental.
* Heroes already in your save keep their colours. Make a new one to see changes.

## The 3D view

**Spin** turns the model, **Tint** applies the item's colours. Models are shown in their rest pose without particles,
so some things look different in game.

## Top bar

| Control | What it does |
|---|---|
| Status pill | game and tool state (running, edits waiting) |
| **Live: off/on** | send edits into the running game, see [Live editing](guide-live.md) |
| **My items**, **Mods**, **Missions**, **Docs** | the other pages |
| **Game rules** | information about the old ini multipliers (they never worked and were removed) |
| **Import** / **Export** | load or save your edits as a mod file (JSON) |
| **Discard all** | throw away every edit |
| **Restore original game** | put the shipped files back from the backup |
| **Apply to game** | write your edits into the game (game must be closed) |

## Applying safely

1. Close the game. The tool refuses to write while `DunDefGame.exe` runs (both the 32 and 64-bit builds).
2. Press **Apply to game**. The original file is backed up the first time to `ModTool\data\backup`.
3. Start the game and test with a fresh item.
4. If something is wrong press **Restore original game**: the result is byte-identical to the original.

Only the English (INT) files are modded. Playing online with modded files can desync or get you removed.
