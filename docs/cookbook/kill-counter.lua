-- Title: Kill counter
-- Level: intermediate
-- What it does: counts the enemies that die in the level and draws the number under the clock position. "kills" prints it, a new level starts at zero.
-- Uses: forge.after, forge.command, forge.call (canvas), call:get
local kills = 0
local WHITE = { r = 1, g = 1, b = 1, a = 1 }

forge.after("DunDefEnemy.Died", function() kills = kills + 1 end)
forge.after("DunDefGameReplicationInfo.PostBeginPlay", function() kills = 0 end)

forge.after("DunDefViewportClient.PostRender", function(call)
  local cv = call:get("Canvas")
  if not cv then return end
  local sc = forge.call(cv, "GetNudgedScaleTo768", 0.5) or 1
  forge.call(cv, "SetDrawColor", 255, 160, 120, 255)
  forge.call(cv, "SetPos", 20 * sc, 90 * sc)
  forge.call(cv, "DrawTextShadowed", "Kills " .. kills, false, sc * 0.8, sc * 0.8, false, false, WHITE, -1, -1, -1, -1)
end)

forge.command("kills", function() forge.log("kills this level: " .. kills) end)
