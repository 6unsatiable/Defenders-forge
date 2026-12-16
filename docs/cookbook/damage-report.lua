-- Title: Damage meter report
-- Level: intermediate
-- What it does: "dmg" prints the damage table of the current scope (wave, level or session), "dmg next" cycles the scope, "dmg toggle" shows or hides the meter, "dmg reset" clears it and "dmg history" lists the finished waves.
-- Uses: forge.command, forge.log, DamageMeter.snapshot, DamageMeter.history, DamageMeter.reset, DamageMeter.toggle, DamageMeter.nextScope, DamageMeter.perf, CombatHud.toggle
forge.command("dmg", function(args)
  if not DamageMeter then forge.log("damagemeter.lua is not installed") return end
  local verb = (args or ""):match("%S+")
  if verb == "next" then forge.log("scope " .. tostring(DamageMeter.nextScope()))
  elseif verb == "toggle" then forge.log("meter shown: " .. tostring(DamageMeter.toggle()))
  elseif verb == "reset" then DamageMeter.reset("wave"); forge.log("wave scope cleared")
  elseif verb == "history" then forge.log(#DamageMeter.history() .. " finished waves kept")
  elseif verb == "hud" and CombatHud then forge.log("combat HUD shown: " .. tostring(CombatHud.toggle()))
  else
    local snap = DamageMeter.snapshot()
    forge.log(string.format("%s: %d damage in total, %d dps", snap.scope, snap.total, snap.dps))
    for _, p in ipairs(snap.players) do
      forge.log(string.format("  %-12s %7d  %5.1f%%  %d kills", p.name, p.dmg, p.share, p.kills))
    end
    forge.log("own cost counters: " .. tostring(next(DamageMeter.perf()) ~= nil))
  end
end)
