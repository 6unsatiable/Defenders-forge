forge.settings.declare("fx_unrestored", { enabled = { type = "bool", default = false, label = "Enabled" } }, { label = "Unrestored" })
forge.after("DunDefGameReplicationInfo.BeganCombatPhase", function()
  if not forge.settings.get("fx_unrestored", "enabled") then return end
  local m = forge.all("Main")[1]
  m:set("GlobalEnemyHealthMultiplier", m:get("GlobalEnemyHealthMultiplier") * 3)   -- never put back
end)
