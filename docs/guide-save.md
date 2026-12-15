# My items (save editor)

The **My items** page (`/save.html`) edits your own heroes and owned items and can put new items in your item box.
Default item templates are not touched.

## Writing to the save

1. **Close the game.** Writes are refused while it runs.
2. Edit heroes and items. Changes are collected, nothing is written yet.
3. Press **Write to save**. Every write first backs up the save into `ModTool\data\save-backups`.
4. **Undo last save** restores the previous file. **Reload** re-reads the file from disk.

The game saves only at certain points. If progress is missing, play to a wave end or return to the Tavern before
quitting. One value in the save header is not understood and is copied unchanged.

## Checks

The page checks the save against the game's rules:

| Level | Meaning |
|---|---|
| BLOCK | stops the write (some can be written anyway after a warning) |
| FIX | repaired automatically when you write, for example hero colours outside 0 to 2 |
| WARN | advice only |

**Repair now** writes only the automatic repairs.

## Give me an item

**+ Give me an item** opens a picker. Choose a template and the item is added to your
item box.

## Sync 32/64-bit

The game has separate saves for the 32-bit and 64-bit builds. **Sync 32/64-bit** merges them: it keeps the more
advanced hero (by name and class) and unites the item boxes by item id. Other choices copy a whole save in one
direction or make both match the newer one. Both builds are backed up to `data\save-backups\sync-<time>`,
everything is read back after writing, and **Undo last sync** restores it.

From a command line: `node server\sync-saves.js [--auto|--32to64|--64to32] [--merge|--newest] [--force] [--quiet]`.
Exit code 0 means done or nothing to do, 2 refused (game running, would lose progress), 1 error.

Optional automatic sync: switch it on in the Sync panel and the Play batch files merge saves before the game starts.
