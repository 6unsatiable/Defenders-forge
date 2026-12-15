-- Title: Enemy health and damage multipliers
-- Level: intermediate
-- What it does: "enemies 2 0.5" doubles enemy health and halves their damage; "enemies reset" puts the values back. Host only.
-- Uses: forge.command, forge.all, obj:get, obj:set, ForgeNet.hostOnly (optional)
local original = {}

local function main() return forge.all("Main")[1] end

local function scale(prop, factor)
  local m = main()
  if not m then return end
  original[prop] = original[prop] or m:get(prop)
  m:set(prop, original[prop] * factor)
end

forge.command("enemies", function(args)
  if ForgeNet and not ForgeNet.hostOnly("enemies") then return end
  local a, b = (args or ""):match("(%S+)%s*(%S*)")
  if a == "reset" then
    local m = main()
    if m then for prop, v in pairs(original) do m:set(prop, v) end end
    original = {}
    forge.log("enemy multipliers reset")
    return
  end
  local health, damage = tonumber(a), tonumber(b)
  if not health then forge.log("use: enemies <health> [damage] | enemies reset") return end
  scale("GlobalEnemyHealthMultiplier", health)
  if damage then scale("GlobalEnemyDamageMultiplier", damage) end
  forge.log("enemy health x" .. health .. (damage and (", damage x" .. damage) or ""))
end)
