# Add your own items and art

There are three levels of "my own stuff", from easy to hard. This page says plainly what works today and what does not.

| What you want | How | State |
|---|---|---|
| Change how existing items look and what they do | The editor (main page) edits item templates | Works. Needs the game closed, then **Apply to game** |
| Give yourself an item with your own name, stats and colour | A Lua mod (this page), or **My items > + Give me an item** | Works. Name, damage, max level, colour and pet stat arrive in the save file |
| Bring your own 3D models and pictures into the game | The **Assets** page, used as props in generated maps | Works in the 64-bit game for props in maps. Not for weapons, armour or pets |
| A brand-new weapon model, animated characters, new sounds | Not available | Research only |

> **Warning.** Use art you made yourself or have the right to use. The tool ships no game art and you should not copy game art into your own projects or share it.

## 1. Change what an item looks like and does

1. Close the game. Open the main page and pick an item in the library.
2. Change its properties in the right-hand panel (stats, colours, names come from the game's `.INT` files) and watch the 3D preview.
3. Press **Apply to game**. The original file is backed up the first time; **Restore original game** puts it back, byte for byte.
4. Test with a **newly dropped or bought** item. Items you already own keep the stats stored in your save; use **My items** to change those.

Details: [Item and hero editor](guide-editor.md) and [My items](guide-save.md).

## 2. Create an item with your own name and stats

You can make an item from any template. Create `myitem.lua` in your mods folder (see [Your first mod](tutorial-first-mod.md) for where):

```lua
local ITEM = {
  base = "DunDefEquipment.EquipmentSquire.BroadswordStyle2",   -- the game's template; copy names from the tool's item list
  fields = {
    UserEquipmentName = "Blade of the First Mod",
    Level = 1, MaxEquipmentLevel = 60,
    WeaponDamageBonus = 5000,
    PrimaryColorOverride = { r = 0.2, g = 0.5, b = 2.0, a = 1 },
    MinimumSellWorth = 1, MaximumSellWorth = 1,
  },
}

forge.command("myitem", function()
  local pc = forge.all("DunDefPlayerController")[1]
  local pawn = pc and pc:get("Pawn")
  if not pawn then forge.log("myitem: go into a level first") return end
  local template = forge.find(ITEM.base)
  if not template then forge.log("myitem: template not found: " .. ITEM.base) return end
  local hm = forge.call(pc, "GetHeroManager")
  local drop = forge.call(hm, "ServerCreateDroppedEquipment", template, pawn, 0.01, true)
  if not drop then forge.log("myitem: the game refused to create the item") return end
  local item = drop:get("MyEquipmentObject")
  if not item then forge.log("myitem: the new item has no object") return end
  for name, value in pairs(ITEM.fields) do
    local ok, err = pcall(function() item:set(name, value) end)
    if not ok then forge.log("myitem: could not set " .. name .. ": " .. tostring(err)) end
  end
  forge.call(drop, "Server_Activate", pc, true, 0)
  forge.log("gave you " .. ITEM.fields.UserEquipmentName)
end)
```

Start a level, press F1, type `myitem`. The item appears as a normal item, is saved with your hero, and no default template is touched. It is the same mechanism as the bundled `customitems.lua` (try `item list` there); the properties use the same names as the save file. Each property is set inside `pcall`, so one the game refuses is written to the log and skipped instead of stopping the command.

To find template names and property names, use the editor's item list, or `forge.describe("ClassName")` which returns text lines describing a class ([API reference](api-reference.md)).

## 3. Your own models and textures (props in maps)

The **Assets** page converts your files into the game's own object types and builds a package:

* **Meshes**: Wavefront `.obj` files (text, with faces; at most 65,535 vertices each).
* **Textures**: `.png` pictures.

Steps:

1. Open **Assets**, create a project (it becomes the package `FG_Assets_<Name>`).
2. Drop your `.obj` and `.png` files on the page. A PNG becomes a texture and an unlit material called `<name>_Mat`; an OBJ becomes a mesh. The page tells you at once about wrong formats and broken files.
3. Select a mesh to set **Axes** (`z-up` for Blender, `y-up` for Unity or Maya), **Scale** (a hero is roughly 180 units tall), **Collision** and which material each slot uses. The preview is a software renderer: faces seen from behind are painted red, and a mostly red mesh needs another axes option.
4. Fix every error in the checks list, then press **Build package**. The result is `data\assets-out\FG_Assets_<Name>.upk` with a report.
5. Open the **Level editor**. Your meshes are offered under **custom** in the **Prop** tool. Place them, and **Build map** embeds the project in the map ([Your first map](tutorial-first-map.md)).

**What is proven:** textures and meshes loaded and drew in the 64-bit game when embedded in a generated map (cubes, a two-material tower and a re-imported stock mesh), then going to a stock map and back did not crash. **What is not:** the 32-bit game was not run, installing a loose package that no map uses is switched off because it was never shown to load, and weapons, armour and pets use skeletal meshes, which the tool cannot build. A translucent PNG is drawn solid. The full status table is in [Custom assets and art](custom-assets.md).

## Where next

* All options of the Assets page: [Custom assets and art](custom-assets.md).
* Give your item a setting, a menu entry or a hotkey: [Settings](ref-settings.md) and [In-game menu](ref-menu.md).
