# Settings for your mods

Every option a mod offers should be a **setting**. The player then changes it in the in-game menu or on the tool's **Settings** page, and it is saved between games, with no extra code in your mod. This page is the reference. For a walk-through see [Your first mod](tutorial-first-mod.md).

## Declare, read, change

```lua
-- declare what your mod offers once, at the top of the file; the menu builds its page from this
forge.settings.declare("mymod", {
  enabled = { type = "bool",   default = true,  label = "Enabled" },
  speed   = { type = "number", default = 1.0, min = 0.5, max = 3, step = 0.25, label = "Speed" },
  count   = { type = "int",    default = 5, min = 1, max = 10, label = "Count", desc = "shown under the row" },
  mode    = { type = "choice", default = "b", options = { "a", "b", "c" }, label = "Mode" },
  name    = { type = "string", default = "bob" },
}, { label = "My Mod" })

local speed = forge.settings.get("mymod", "speed")    -- the declared default if nothing is stored
forge.settings.set("mymod", "speed", 2)               -- checked against the declaration, saved; returns what was stored
forge.settings.set("mymod", "speed", nil)             -- remove the stored value (back to the default)
forge.settings.nudge("mymod", "speed", 1)             -- one step up (-1: down); toggles a bool, cycles a choice
forge.settings.onchange("mymod", function(key, new, old, mod) end)
```

| Field | Meaning |
|---|---|
| `type` | `bool`, `int`, `number`, `string` or `choice` |
| `default` | used until something is stored. A setting may also be written as just its default (`name = "bob"`): the type follows the default |
| `min`, `max`, `step` | range for `int` and `number`. `step` defaults to 1 for an int, or about a twentieth of the range |
| `options` | the allowed values of a `choice` |
| `label`, `desc` | the name shown in the menu and a line of help below it |
| `order` | sorting number (otherwise by name). Or give the table as a list `{ { key = "a", ... }, { key = "b", ... } }` to fix the order |

The third argument of `declare` is `{ label = "..." }`, the name of the mod in the menu (the default is the mod name).

## What is checked and stored

* Values keep their type. `set` accepts booleans, numbers and text; anything else, NaN or infinity raises an error.
* A declared setting is coerced to its type (`"false"` becomes a bool, `2.6` becomes 3 for an int) and clamped to `min` and `max`; a `choice` must be one of `options`.
* `get(mod, key, default)` also works without a declaration; then it returns whatever type was stored, or `default`.
* Declaring again replaces the earlier declaration (a reloaded mod does that).
* Mod and key names may use letters, digits, `-` and `_` (and `.` in a key), up to 60 characters. Text values are limited to 2000 characters and there is room for 5000 settings in all.
* `forge.settings.declared()` returns every declared mod with its settings and values, `definition(mod, key)` one declaration, and `format(def, value)` the text the menu shows.

Read the values you need **inside** your hooks with `get` (it is cheap), or react in `onchange`; do not copy them once at load, or a change in the menu will not reach your code.

## Where it is stored

`ForgeMods\settings.ini`, one section per mod. The file is plain text, re-read about once a second when it changes (hand edits apply without a reload) and rewritten atomically under a lock, so two programs changing it at once do not lose each other's keys.

## The Settings page of the tool

The page lists every mod's options for the 32-bit or the 64-bit build, **even while the game is closed**. It does not run your Lua: it reads your `declare(...)` call as text. For it to understand a declaration:

* use literal tables: constants, `..` and arithmetic on constants, local constants such as option lists, `local S = forge.settings` aliases and the list form are understood; a value it cannot know (a function call, say) is flagged on the page;
* optional extra fields (ignored by the loader, used by the page): `ui = "color"` (colour picker, value `#rrggbb` or `r,g,b`), `ui = "key"` (click, then press a key; stored as the game's key name such as `F5`), `ui = "slider"`, `"number"`, `"dropdown"`, `"radio"` or `"text"`, and `group = "Display"` for a heading.

Features of the page: search over every option, a gold dot and "Default: ..." on changed options, a reset arrow per row, **Reset this mod**, **Reset all**, an Undo in the toast after every change, export and import (JSON), profiles that work for both builds and the built-in presets Casual, Hardcore and Co-op host.

While the game is **closed** the page edits `settings.ini` (after a copy to `data\settings-backups`, the last 40 are kept). While the game **runs** it can only write through the test bridge (`Bridge=1`, with the game window in front); without the bridge it refuses, so the game and the tool never write the file at the same time.

## forge.ini is different

`forge.ini` holds the **loader's** switches (`SkipLauncher`, `Structs`, `SafeMode`, per-mod on/off under `[Mods]` and so on), not your mod's options. See the table in [Install](install.md#10-forgeini-options).

## See also

* [In-game menu](ref-menu.md): how declared settings appear in the menu, and how to add your own page.
* [Cookbook: A page in the Forge menu](cookbook.md#a-page-in-the-forge-menu).
