-- Title: Remember something between games
-- Level: beginner
-- What it does: counts how many times the game started with this mod and the best number of kills you reached. forge.store keeps numbers, text, booleans and tables of them in ForgeMods\data.
-- Uses: forge.store, forge.recall, forge.after, forge.command, forge.log
local data = forge.recall("progress", { starts = 0, best = 0 })   -- the default when nothing was stored yet
data.starts = data.starts + 1
forge.store("progress", data)

local kills = 0
forge.after("DunDefEnemy.Died", function()
  kills = kills + 1
  if kills > data.best then
    data.best = kills
    forge.store("progress", data)   -- a hot reload of this file keeps the numbers too
  end
end)
forge.after("DunDefGameReplicationInfo.PostBeginPlay", function() kills = 0 end)

forge.command("savedcount", function()
  forge.log(string.format("started %d times, best kills in one level %d", data.starts, data.best))
end)
