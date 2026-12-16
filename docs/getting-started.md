# First run

This page takes you from an installed tool to your first edit and your first mod. Not installed yet? Start with [Install](install.md).

## Requirements

* Windows with Dungeon Defenders installed (the tool sits in a `ModTool` folder inside the game folder).
* Node.js 22 or newer to run the editor from source, **or** the single-file program in `ModTool\dist`
  (`defenders-forge-win-x64.exe`, no Node needed; start it with `--game "<folder containing UDKGame>"` if it is not
  inside the game folder).

## Start the editor

1. Double-click **Start Mod Tool.bat**. A black window opens; keep it open.
2. Your browser opens `http://localhost:8777`. The top bar shows a status pill ("Loading..." then the game state).
3. Pick an item on the left, edit it on the right, watch the 3D preview in the middle.

Edits are saved automatically in `ModTool\data` but they do **not** touch the game until you press **Apply to game**
(close the game first). **Restore original game** puts the shipped files back.

## Start the game with mods

Use **Play with Live Editing.bat** (32-bit) or **Play 64-bit with Mods.bat**. They start the game without
administrator rights, which the loader and live editing need. Mod files go in
`Binaries\Win32\ForgeMods\mods` (or `Win64`). Logs: `ForgeMods\forge.log`.

In game, press **F1** for the console. `forge reload` reloads mods, and every command your mods add works there.

## Your first mod in two minutes

1. Open the **Mods** page, press **Install mod...** (or save a file named `hello.lua` into the mods folder).
2. Paste:

```lua
forge.command("hello", function(args)
  forge.log("Hello from my mod. You typed: " .. tostring(args))
end)
```

3. Save. Within a second the loader reloads. In game press F1 and type `hello world`.
4. Open `ForgeMods\forge.log` (or the Mods page log view) and see the line.

Next: the longer walk-through [Your first mod in 10 minutes](tutorial-first-mod.md), then [Writing Lua mods](lua-api.md) and the [Cookbook](cookbook.md).

## Ports and options

| Option | How | Default |
|---|---|---|
| Port | environment variable `PORT` | 8777 |
| Game folder | environment variable `DD_GAME` or `--game` | the folder above `ModTool` |
| Data folder | environment variable `DD_DATA` | `ModTool\data` |
| Language | environment variable `DD_LANG` | `INT` (only English files are modded) |

## Good to know

* You edit item **templates**. Items you already own keep the stats stored in your save: test with newly dropped or
  bought items, or edit your save on the [My items](guide-save.md) page.
* Drops are randomised around the template values.
* The 3D view and tint approximate the in-game materials.
* Do not delete `ModTool\data\backup` while mods are applied: it is what **Restore original game** uses.
