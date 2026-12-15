-- Title: Log how long each wave takes
-- Level: intermediate
-- What it does: writes the wave number and its duration to forge.log when a combat phase ends.
-- Uses: forge.after, forge.time, forge.log
local started, wave = nil, 0

forge.after("DunDefGameReplicationInfo.BeganCombatPhase", function()
  wave = wave + 1
  started = forge.time()
  forge.log("combat phase " .. wave .. " started")
end)

forge.after("DunDefGameReplicationInfo.EndedCombatPhase", function()
  if started then
    forge.log(string.format("combat phase %d took %.1f seconds", wave, forge.time() - started))
    started = nil
  end
end)
