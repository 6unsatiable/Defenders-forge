-- Title: A larger mana pool from the menu
-- Level: intermediate
-- What it does: the "Mana x" setting multiplies your hero's maximum mana. The game rewrites the maximum from the hero stats every few seconds (DunDefPlayer.UpdateStats), so the value is put back right after every update. Only your own hero changes in multiplayer.
-- Uses: forge.after, forge.settings.declare, forge.settings.get, forge.all, call:self, obj:get, obj:set, ForgeNet.isLocalPawn
local MOD = "manapool"
forge.settings.declare(MOD, {
  factor = { type = "number", default = 2, min = 0.5, max = 10, step = 0.25, label = "Mana x" },
}, { label = "Mana pool" })

local base   -- the hero's own maximum, read before we change it

forge.after("DunDefPlayer.UpdateStats", function(call)
  local pawn = call:self()
  if ForgeNet and not ForgeNet.isLocalPawn(pawn) then return end   -- never somebody else's hero
  local pc = forge.all("DunDefPlayerController")[1]
  if not pc then return end
  base = base or pc:get("MaxManaPower")
  local max = base * forge.settings.get(MOD, "factor")
  pc:set("MaxManaPower", max)
  pawn:set("MaxManaPower", max)
end)

forge.after("DunDefGameReplicationInfo.PostBeginPlay", function() base = nil end)   -- another level, maybe another hero
