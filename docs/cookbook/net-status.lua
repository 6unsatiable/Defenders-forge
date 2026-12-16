-- Title: Single player, host or client
-- Level: intermediate
-- What it does: "netstatus" prints the game mode, who is in the game and which hero is yours. A host-only action asks ForgeNet.hostOnly first. ForgeNet comes from forgenet.lua; without it the mod falls back to single player behaviour.
-- Uses: forge.command, forge.log, ForgeNet.mode, ForgeNet.modeName, ForgeNet.isHost, ForgeNet.isClient, ForgeNet.localPC, ForgeNet.controllers, ForgeNet.players, ForgeNet.isLocalPawn, ForgeNet.hostOnly, ForgeNet.first, ForgeNet.forget
forge.command("netstatus", function(args)
  if not ForgeNet then forge.log("forgenet.lua is not installed: treating this as single player") return end
  if (args or "") == "forget" then ForgeNet.forget() end   -- drop remembered objects (after changing level by hand)
  forge.log(string.format("mode %d (%s), host %s, client %s", ForgeNet.mode(), ForgeNet.modeName(), tostring(ForgeNet.isHost()), tostring(ForgeNet.isClient())))
  local me = ForgeNet.localPC()
  forge.log("local controller found: " .. tostring(me ~= nil) .. ", controllers: " .. #ForgeNet.controllers())
  for _, p in ipairs(ForgeNet.players()) do   -- { pc, name, pawn }
    forge.log(string.format("  %s%s", p.name, (p.pawn and ForgeNet.isLocalPawn(p.pawn)) and "  (you)" or ""))
  end
  local world = ForgeNet.first("WorldInfo", 30)   -- remembered for 30 s instead of a scan on every call
  forge.log("world found: " .. tostring(world ~= nil))
  if ForgeNet.hostOnly("netstatus host check") then forge.log("you may use host-only features") end
end)
