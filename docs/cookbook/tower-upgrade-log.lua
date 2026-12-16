-- Title: Log defense upgrades
-- Level: intermediate
-- What it does: logs the level of a defense and what the next upgrade costs just before it is upgraded, and counts new defenses per wave.
-- Uses: forge.hook, forge.after, forge.call, forge.log, call:self, obj:get, obj:name
local built = 0

forge.after("DunDefTower.PostBeginPlay", function() built = built + 1 end)
forge.after("DunDefGameReplicationInfo.EndedCombatPhase", function()
  forge.log(built .. " defense(s) were built since the last wave")
  built = 0
end)

forge.hook("DunDefTower.DoUpgrade", function(call)
  local tower = call:self()
  local ok, cost = pcall(forge.call, tower, "GetCostToUpgradeTower")
  forge.log(string.format("upgrading %s from level %s, next level costs %s", tower:name(), tostring(tower:get("UpgradeLevel")), ok and tostring(cost) or "?"))
end)
