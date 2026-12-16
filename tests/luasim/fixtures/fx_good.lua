-- A small well-behaved mod, the pattern new mods should follow (see MODDING.md): declared settings with limits and labels, a command,
-- a Forge menu page through onForgeMenu, host authority, a cached handle, and everything restored when it is switched off.
forge.settings.declare("fx_good", {
  enabled = { type = "bool", default = false, label = "Fx good", order = 1, desc = "Doubles enemy health while on (host only)" },
  factor  = { type = "number", default = 2, min = 1, max = 5, step = 0.5, label = "Health x", order = 2, desc = "Enemy health factor" },
}, { label = "Fx good" })
local function isOn() return forge.settings.get("fx_good", "enabled") end
local active = false
local function off() if ForgeMult then ForgeMult.clear("fx_good") end active = false end
forge.after("DunDefGameReplicationInfo.BeganCombatPhase", function()
  if not isOn() or (ForgeNet and not ForgeNet.isHost()) then return end
  ForgeMult.set("fx_good", "GlobalEnemyHealthMultiplier", forge.settings.get("fx_good", "factor")); active = true
end)
forge.after("DunDefGameReplicationInfo.EndedCombatPhase", off)
forge.settings.onchange("fx_good", function(key, new) if key == "enabled" and not new then off() end end)
forge.command("fxgood", function(args)
  if ForgeNet and not ForgeNet.hostOnly("Fx good") then return end
  forge.settings.set("fx_good", "enabled", (args or ""):match("on") ~= nil)
  forge.log("fx good " .. (isOn() and "ON" or "off"))
end)
local function onForgeMenu(fn) if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end end
onForgeMenu(function() ForgeMenu.page("Fx good", function() return {
  { label = function() return "Fx good: " .. (isOn() and "ON" or "off") end, enter = function() forge.settings.set("fx_good", "enabled", not isOn()) end },
} end) end)
