-- Title: Count deaths, report the result
-- Level: intermediate
-- What it does: counts the times your hero died in a level and logs the result when the level ends in victory or game over. Persists the totals with forge.store.
-- Uses: forge.after, forge.store, forge.recall, forge.log, call:self, obj:get
local totals = forge.recall("totals", { deaths = 0, wins = 0, losses = 0 })
local deaths = 0

forge.after("DunDefPlayer.Died", function(call)
  deaths = deaths + 1
  totals.deaths = totals.deaths + 1
end)
forge.after("DunDefGameReplicationInfo.PostBeginPlay", function() deaths = 0 end)
forge.after("DunDefGameReplicationInfo.DoLevelVictory", function()
  totals.wins = totals.wins + 1
  forge.store("totals", totals)
  forge.log("victory with " .. deaths .. " death(s); wins so far " .. totals.wins)
end)
forge.after("Main.ShowGameOver", function()
  totals.losses = totals.losses + 1
  forge.store("totals", totals)
  forge.log("game over after " .. deaths .. " death(s); losses so far " .. totals.losses)
end)
