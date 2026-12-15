-- Title: Set maximum mana
-- Level: beginner
-- What it does: "mana 8000" raises the mana limit and fills it. Without a number it uses 5000.
-- Uses: forge.command, forge.all, obj:get, obj:set, forge.call
forge.command("mana", function(args)
  local n = tonumber((args or ""):match("%S+")) or 5000
  local pc = forge.all("DunDefPlayerController")[1]
  if not pc then forge.log("mana: not in a level") return end
  pc:set("MaxManaPower", n)
  local pawn = pc:get("Pawn")
  if pawn then pawn:set("MaxManaPower", n) end
  pc:set("ManaPower", n)
  forge.call(pc, "NotifyManaChanged", true)
  forge.log("mana set to " .. n)
end)
