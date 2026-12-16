-- Title: Minimum damage on enemies
-- Level: beginner
-- What it does: every hit on an enemy does at least the "Minimum hit" setting (default 10) of damage. Shows call:get and call:set in a before-hook.
-- Uses: forge.hook, forge.settings.declare, forge.settings.get, call:get, call:set
forge.settings.declare("damagefloor", {
  minimum = { type = "int", default = 10, min = 0, max = 1000, label = "Minimum hit" },
}, { label = "Minimum damage" })

forge.hook("DunDefEnemy.TakeDamage", function(call)
  local amount = tonumber(call:get("DamageAmount")) or 0
  local least = forge.settings.get("damagefloor", "minimum")   -- read inside the hook so a menu change applies at once
  if amount > 0 and amount < least then call:set("DamageAmount", least) end
end)
