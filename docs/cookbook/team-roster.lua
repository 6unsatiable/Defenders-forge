-- Title: Everybody in the game
-- Level: intermediate
-- What it does: draws a small list of the players' names and their health in the top right. Shows how to loop over players (not over forge.all every frame) and how to recognise your own hero.
-- Uses: forge.after, forge.call (canvas), forge.time, call:get, obj:get, ForgeNet.players, ForgeNet.isLocalPawn
local WHITE = { r = 1, g = 1, b = 1, a = 1 }
local rows, at = {}, -10

local function refresh()
  rows = {}
  if not ForgeNet then return end
  for _, p in ipairs(ForgeNet.players()) do   -- scanned at most every 3 s by ForgeNet itself
    local ok, hp = pcall(function() return math.floor(p.pawn:get("Health")) end)
    rows[#rows + 1] = string.format("%s%s  %s", p.name, ForgeNet.isLocalPawn(p.pawn) and " *" or "", ok and hp or "down")
  end
end

forge.after("DunDefViewportClient.PostRender", function(call)
  local cv = call:get("Canvas")
  if not cv or not ForgeNet then return end
  if forge.time() - at > 1 then at = forge.time(); pcall(refresh) end
  local sc = forge.call(cv, "GetNudgedScaleTo768", 0.5) or 1
  local w = cv:get("SizeX")
  forge.call(cv, "SetDrawColor", 200, 255, 200, 255)
  for i, text in ipairs(rows) do
    forge.call(cv, "SetPos", w - 220 * sc, (20 + i * 18) * sc)
    forge.call(cv, "DrawTextShadowed", text, false, sc * 0.7, sc * 0.7, false, false, WHITE, -1, -1, -1, -1)
  end
end)
