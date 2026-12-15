# Live editing and game rules

## Live editing

1. Start the game with **Play with Live Editing.bat**. The game is normally set to *Run as administrator*, which blocks
   the tool; this starts it normally, once, and changes no Windows setting.
2. In the editor press **Live: off** so it reads **Live: on**.
3. Edits go into the running game as you make them. **Undo** and **Reset** put the old values back.

Notes:

* Live edits change memory only: restarting the game clears them. Anything the game saves while you play (your hero,
  owned items) can keep a change.
* Numbers, colours, checkboxes and part swaps work; names and text do not.
* Some changes only show on newly spawned things (enter a new level). Material glow values may not redraw until then.
* Live editing is Windows only.

## Game rules

The **Game rules** button explains the old ini multipliers (jump, damage, loot, enemy multipliers). The game never read
them from its ini, so they were removed. If an older version wrote them, **Apply** or **Restore** puts the original
values back. To scale enemies use a Lua mod, for example [Enemy health and damage multipliers](cookbook.md).
