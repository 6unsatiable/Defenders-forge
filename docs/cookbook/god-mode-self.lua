-- Title: God mode for your own hero
-- Level: beginner
-- What it does: your hero takes no damage; "god" switches it. Other players are not protected.
-- Uses: forge.hook, call:set, call:self, forge.command, ForgeNet (optional, from forgenet.lua)
local on = true

local function noDamage(call)
  if not on then return end
  if ForgeNet and not ForgeNet.isLocalPawn(call:self()) then return end
  call:set("DamageAmount", 0)
end

forge.hook("DunDefPlayer.TakeDamage", noDamage)
forge.hook("DunDefPlayer_Summoner.TakeDamage", noDamage)

forge.command("god", function()
  on = not on
  forge.log("God mode " .. (on and "ON" or "off"))
end)
