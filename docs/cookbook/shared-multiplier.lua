-- Title: Share an enemy multiplier with other mods
-- Level: intermediate
-- What it does: "enemyx 2" makes enemy damage twice as strong through ForgeMult, "enemyx off" removes it. Several mods can scale the same value: the game gets original x every mod's factor, and when the last factor is removed the original comes back exactly.
-- Uses: forge.command, forge.log, ForgeMult.set, ForgeMult.get, ForgeMult.clear, ForgeMult.effective, ForgeMult.list, ForgeMult.reset
local PROP = "GlobalEnemyDamageMultiplier"
forge.command("enemyx", function(args)
  if not ForgeMult then forge.log("forgemult.lua is not installed") return end
  local word = (args or ""):match("%S+")
  if word == "off" then
    ForgeMult.clear("enemyx", PROP)   -- without the property: every factor of this owner
  elseif word == "reset" then
    ForgeMult.reset()                 -- forget all owners (done by itself on a new level)
  elseif tonumber(word) then
    local ok, err = pcall(ForgeMult.set, "enemyx", PROP, tonumber(word))   -- a factor of 0 or less than 0 raises an error
    if not ok then forge.log("refused: " .. tostring(err)) return end
  end
  forge.log(string.format("my factor %s, game value now %s", tostring(ForgeMult.get("enemyx", PROP)), tostring(ForgeMult.effective(PROP))))
  for _, f in ipairs(ForgeMult.list()) do forge.log(string.format("  %s %s x%s", f.owner, f.prop, tostring(f.factor))) end
end)
