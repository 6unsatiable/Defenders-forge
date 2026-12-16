-- Title: Give myself a custom item
-- Level: advanced
-- What it does: "myitem" creates a sword with your own name, damage and colour in your item box (a normal item, saved with your hero).
-- Uses: forge.command, forge.all, forge.find, forge.call, obj:get, obj:set, pcall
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
