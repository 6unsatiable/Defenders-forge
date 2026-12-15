-- Title: List the item box (needs Structs=1)
-- Level: advanced
-- What it does: "itembox" logs the name of each item in your item box. Needs Structs=1 under [Forge] in forge.ini.
-- Uses: forge.command, forge.all, forge.call, obj:array, list handles (#list, list[i]), pcall
forge.command("itembox", function()
  local pc = forge.all("DunDefPlayerController")[1]
  if not pc then forge.log("itembox: not in a level") return end
  local ok, err = pcall(function()
    local hm = forge.call(pc, "GetHeroManager")
    local box = hm:array("ItemBoxEquipments")
    forge.log("item box has " .. #box .. " items")
    for i = 1, math.min(#box, 20) do
      forge.log(i .. ": " .. tostring(box[i]:get("UserEquipmentName")))
    end
  end)
  if not ok then forge.log("itembox: " .. tostring(err) .. " (is Structs=1 set?)") end
end)
