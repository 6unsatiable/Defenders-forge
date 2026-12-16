-- Title: Count something for the achievements
-- Level: intermediate
-- What it does: adds one to the "kills" counter for every enemy that dies and records a best time with Ach.min. "achinfo" prints the counter, the title you wear and whether the first achievement is unlocked; a handler logs every unlock.
-- Uses: forge.after, forge.command, forge.log, forge.timer, Ach.bump, Ach.max, Ach.min, Ach.stat, Ach.title, Ach.unlocked, Ach.list, Ach.onUnlock, Ach.grantTitle
forge.after("DunDefEnemy.Died", function()
  if Ach then Ach.bump("kills") end   -- adds 1 and unlocks what the counter reaches
end)

forge.timer(0.2, function()   -- achievements.lua may load after this file
  if Ach then Ach.onUnlock(function(def) forge.log("unlocked: " .. tostring(def.name or def.id)) end) end
end)

forge.command("achinfo", function(args)
  if not Ach then forge.log("achievements.lua is not installed") return end
  if args == "best" then Ach.max("best_wave", 5); Ach.min("fastest_win", 300) end
  if args == "title" then Ach.grantTitle("Cookbook Cook", "cookbook") end
  local first = Ach.list()[1]
  forge.log(string.format("kills %s, title '%s', first achievement %s unlocked: %s", tostring(Ach.stat("kills")), tostring(Ach.title()),
    first and tostring(first.id) or "-", tostring(first and Ach.unlocked(first.id))))
end)
