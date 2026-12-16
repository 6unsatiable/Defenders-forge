-- Title: Log every wave
-- Level: beginner
-- What it does: writes a line to forge.log when a combat phase begins and when it ends. The smallest useful hook mod.
-- Uses: forge.after, forge.log, call:name, call:self, obj:class, obj:get
forge.after("DunDefGameReplicationInfo.BeganCombatPhase", function(call)
  local gri = call:self()
  forge.log(call:name() .. " on a " .. gri:class() .. ", wave " .. tostring(gri:get("WaveNumber")))
end)

forge.after("DunDefGameReplicationInfo.EndedCombatPhase", function(call)
  forge.log("combat ended, wave counter " .. tostring(call:self():get("WaveNumber")))
end)
