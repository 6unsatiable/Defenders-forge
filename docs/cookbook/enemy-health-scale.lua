-- Title: Scale the health of new enemies
-- Level: intermediate
-- What it does: every enemy that spawns gets its health multiplied by the "Health x" setting. The change is made 0.25 s after the spawn because the game sets the health a moment after PostBeginPlay.
-- Uses: forge.after, forge.timer, forge.settings.declare, forge.settings.get, call:self, obj:get, obj:set
forge.settings.declare("healthscale", {
  factor = { type = "number", default = 1.5, min = 0.1, max = 20, step = 0.1, label = "Health x" },
}, { label = "Enemy health" })

forge.after("DunDefEnemy.PostBeginPlay", function(call)
  local enemy = call:self()
  forge.timer(0.25, function()
    local factor = forge.settings.get("healthscale", "factor")
    local ok, err = pcall(function()   -- the enemy may be gone after the delay
      local max = enemy:get("HealthMax") * factor
      enemy:set("HealthMax", max)
      enemy:set("Health", max)
    end)
    if not ok then forge.log("healthscale: " .. tostring(err)) end
  end)
end)
