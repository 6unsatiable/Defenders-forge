-- Title: Use the perk bonuses in your own mod
-- Level: advanced
-- What it does: "perkinfo" prints your perk points and the combined damage bonus, "perkgive 2" awards points, "perkboon 1.5" adds a temporary damage boon owned by this mod and "perkboon off" removes it. Needs perks.lua.
-- Uses: forge.command, forge.log, Perks.bonus, Perks.points, Perks.award, Perks.level, Perks.buy, Perks.temp, Perks.clearTemp, Perks.list, Perks.state, Perks.summary, Perks.respec, Perks.restore
local OWNER = "perkbonus"

forge.command("perkinfo", function()
  if not Perks then forge.log("perks.lua is not installed") return end
  forge.log(Perks.summary())
  forge.log(string.format("points %s, damage bonus x%.2f, regen %s %% of health per second", tostring(Perks.points()), Perks.bonus("dmg"), tostring(Perks.bonus("regen"))))
  local first = Perks.list()[1]
  if first then
    forge.log(string.format("first perk %s: level %s of %s", first.name, tostring(Perks.level(first.id)), tostring(first.max)))
    local ok, why = Perks.buy(first.id)   -- true, or false and the reason
    forge.log("buy: " .. tostring(ok) .. (ok and "" or (" (" .. tostring(why) .. ")")))
  end
  forge.log("earned so far: " .. tostring(Perks.state().earned))
end)

forge.command("perkgive", function(args)
  if Perks then Perks.award(tonumber(args) or 1, "cookbook", true) end
end)

forge.command("perkboon", function(args)
  if not Perks then return end
  if args == "off" then Perks.clearTemp(OWNER) else Perks.temp(OWNER, "dmg", tonumber(args) or 1.5) end
  forge.log("damage bonus now x" .. tostring(Perks.bonus("dmg")))
end)

forge.command("perkreset", function(args)
  if not Perks then return end
  forge.log("respec: " .. tostring(Perks.respec(args == "confirm")))   -- asks twice unless confirm is true
  if args == "restore" then Perks.restore() end                       -- put every value the perks changed back
end)
