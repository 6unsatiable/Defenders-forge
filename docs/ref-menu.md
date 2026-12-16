# In-game menu and key bindings

The **Forge menu** (`forgemenu.lua`) is the control panel inside the game. Press **Insert** to open it. Every mod that declares [settings](ref-settings.md) gets a page there without any extra code, and a mod can add pages and hotkeys of its own.

## Using the menu

| Action | Keys | Mouse |
|---|---|---|
| Open / close | Insert | X button |
| Move up / down | Numpad 8 / 2, or Up / Down | hover a row |
| Change a value | Numpad 4 / 6, or Left / Right | the `<` `>` buttons on the row, or the wheel for long pages |
| Select | Numpad 5 or Enter | left click |
| Back | Numpad 0 or Escape | right click, or the Back button |
| Jump | PageUp / PageDown | |

While the menu is open its keys and clicks on it are swallowed, so they do nothing in the game; clicks outside the panel still reach the game. The menu's own settings (**Keep menu keys from the game**, mouse support, number of visible rows, size, opacity, font scale and the theme `gold`, `ocean` or `crimson`) are in **Mod settings**. All menu keys can be rebound on the **Key bindings** page, and **Insert** keeps opening the menu unless you switch that fallback off, so a bad binding cannot lock you out.

Built-in pages include hero tools, enemies and waves, items, the item box editor, maps, **Mod settings** (every declared setting, adjusted live and saved to `settings.ini`), **Key bindings**, and one page per bundled mod such as Perks, Run mods, Minimap or Wave scripts.

## Adding a page

```lua
ForgeMenu.page("Title", function()
  return {
    { label = function() return "A switch: " .. (on and "on" or "off") end,
      enter = function() on = not on end,
      hint = function() return "shown as help for the row" end },
    { label = function() return "A number: " .. n end,
      left = function() n = n - 1 end,
      right = function() n = n + 1 end },
  }
end)
```

Each row is a table with a `label` function and optional `enter`, `left`, `right` and `hint` functions. Write `label` as a function, not a string, so the row reads the current value whenever it is drawn.

Mods load in file-name order, so `forgemenu.lua` may not exist yet when your file runs. Queue the page and the menu adds it when it loads:

```lua
local function onForgeMenu(fn)
  if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end
end
onForgeMenu(function() ForgeMenu.page("Title", function() return { } end) end)
```

A complete, tested example is in the cookbook: [A page in the Forge menu](cookbook.md#a-page-in-the-forge-menu).

Other functions: `ForgeMenu.isOpen()`, `ForgeMenu.setOpen(bool)`, `ForgeMenu.state()`, `ForgeMenu.flash(text)` (a short message in the menu's corner) and `ForgeMenu.theme()` which returns the colours (lists of `{r,g,b}`) so your own overlay can match the menu.

## Hotkeys for your mod

`forgekeys.lua` owns the key bindings page. Register a hotkey from a mod that loads after it (or inside `forge.timer(0.1, ...)`):

```lua
forge.timer(0.1, function()
  if ForgeKeys and ForgeKeys.register then
    ForgeKeys.register("my_id", { label = "My action", default = "None", action = function() return "text to flash" end })
  end
end)
```

The player then binds a key on the **Key bindings** page (press Enter on the row, then the new key; Escape cancels, Delete or Backspace unbinds). The action may return text to flash. An action that returns `false` did not use the key, so the key is **not** swallowed and reaches the game. `ForgeKeys.get(id)` and `ForgeKeys.matches(id, key)` read a binding. Modifier keys (Ctrl, Shift) are not part of a binding, and conflicts with the game's own keys are shown on the row.

## Reading keys yourself

`forge.hook("Console.InputKey", fn)` sees every key and mouse button before the game does. `call:get("Key")` is a name such as `F5` or `LeftMouseButton` and `call:get("Event")` is 0 pressed, 1 released, 2 repeat. To keep the game from reacting call `call:block(true)`; a plain `call:block()` is not enough for key events. Block the press, the repeats and the release of a key you use, and block nothing while your own UI is closed.

## Drawing

Hook `DunDefViewportClient.PostRender` with `forge.after` and use `call:get("Canvas")` only there. Panels and overlays of the bundled mods are drawn this way. The combat HUD hides while the menu is open unless its `in_menu` option says otherwise, and the minimap has the same option.
