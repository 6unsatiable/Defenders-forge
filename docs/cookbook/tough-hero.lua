-- Title: Tough hero (damage taken, with settings)
-- Level: intermediate
-- What it does: your hero takes only part of every hit. The amount is a setting you can change in the Forge menu (Insert) or on the tool's Settings page.
-- Uses: forge.settings.declare, forge.settings.get, forge.hook, call:get, call:set, call:self, ForgeNet (optional, from forgenet.lua)
forge.settings.declare("toughhero", {
  enabled = { type = "bool",   default = true, label = "Enabled" },
  taken   = { type = "number", default = 0.5, min = 0, max = 1, step = 0.05, label = "Damage taken", desc = "1 = normal damage, 0 = none" },
}, { label = "Tough Hero" })

local function soften(call)
  if not forge.settings.get("toughhero", "enabled") then return end
  if ForgeNet and not ForgeNet.isLocalPawn(call:self()) then return end   -- only your own hero
  local d = tonumber(call:get("DamageAmount")) or 0
  call:set("DamageAmount", math.floor(d * forge.settings.get("toughhero", "taken") + 0.5))
end

forge.hook("DunDefPlayer.TakeDamage", soften)
forge.hook("DunDefPlayer_Summoner.TakeDamage", soften)
