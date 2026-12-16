-- Title: Call game functions safely
-- Level: intermediate
-- What it does: "heal" fills your hero's health through the game's own HealDamage and reads the result of GetHealth. Every game call can fail (no hero, wrong arguments), so it runs under pcall and says why.
-- Uses: forge.command, forge.all, forge.call, forge.log, obj:get
forge.command("heal", function()
  local pc = forge.all("DunDefPlayerController")[1]
  local pawn = pc and pc:get("Pawn")
  if not pawn then forge.log("heal: no hero in a level") return end
  local missing = pawn:get("HealthMax") - pawn:get("Health")
  local ok, err = pcall(forge.call, pawn, "HealDamage", missing, pc, nil)   -- arguments in the function's order: amount, instigator controller, damage type
  if not ok then forge.log("heal failed: " .. tostring(err)) return end
  local ok2, health = pcall(forge.call, pawn, "GetHealth", false)   -- false: the current health, true: the maximum
  forge.log("health is now " .. tostring(ok2 and health or pawn:get("Health")))
end)
