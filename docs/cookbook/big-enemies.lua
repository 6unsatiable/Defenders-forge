-- Title: Big and small enemies
-- Level: beginner
-- What it does: every new enemy is drawn at a random size between the "Smallest" and "Largest" settings. Only the look changes.
-- Uses: forge.after, forge.settings.declare, forge.settings.get, call:self, obj:get, obj:set, math.random
forge.settings.declare("bigenemies", {
  smallest = { type = "number", default = 0.8, min = 0.3, max = 3, step = 0.1, label = "Smallest" },
  largest  = { type = "number", default = 1.6, min = 0.3, max = 3, step = 0.1, label = "Largest" },
}, { label = "Big and small enemies" })

forge.after("DunDefEnemy.PostBeginPlay", function(call)
  local lo, hi = forge.settings.get("bigenemies", "smallest"), forge.settings.get("bigenemies", "largest")
  if hi < lo then lo, hi = hi, lo end
  local enemy = call:self()
  enemy:set("DrawScale", enemy:get("DrawScale") * (lo + math.random() * (hi - lo)))
end)
