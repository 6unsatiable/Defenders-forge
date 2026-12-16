-- Title: Change the number of waves
-- Level: intermediate
-- What it does: the next level gets the number of waves in the "Waves" setting (0 keeps the game's number). The game asks for the number when a level starts, so a hook before it can answer with another one.
-- Uses: forge.hook, forge.settings.declare, forge.settings.get, call:get, call:set, forge.log
forge.settings.declare("finalwave", {
  waves = { type = "int", default = 0, min = 0, max = 100, label = "Waves", desc = "0 = the game's own number" },
}, { label = "Number of waves" })

forge.hook("Main.SetFinalWaveNumber", function(call)
  local wanted = forge.settings.get("finalwave", "waves")
  if wanted <= 0 then return end
  forge.log("final wave " .. tostring(call:get("theFinalWaveNumber")) .. " -> " .. wanted)
  call:set("theFinalWaveNumber", wanted)
end)
