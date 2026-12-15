# Missions

The **Missions** page (`/missions.html`) adds your own selectable missions on existing maps by editing the game's
`Startup_INT.upk` through the same backup path as the item editor.

* A new **mission entry** uses a stock map (there is no editor or cooker for new level geometry).
* Pick the map, give the mission a tag and a name, set the maximum wave and the other fields offered.
* **Apply to game** writes the entries (game must be closed); **Restore original game** reverts them.
* Map files that have no menu entry (for example `CrystalArea1`, `EmeraldCity`, `Frostdale`) load with the `map`
  console command from `maps.lua` but no hero spawns there yet.

For per-run tweaks without editing game files (enemy swaps, health multipliers) see the `mission` command of
`maps.lua` and the [cookbook](cookbook.md).
