-- Title: Wave counter on the screen
-- Level: intermediate
-- What it does: draws "Wave 3 / 10" under the top left corner. Draw only inside PostRender and only through the canvas of that call.
-- Uses: forge.after, forge.all, forge.call (canvas), forge.time, call:get, obj:get
local WHITE = { r = 1, g = 1, b = 1, a = 1 }
local gri, looked = nil, -10

forge.after("DunDefViewportClient.PostRender", function(call)
  local cv = call:get("Canvas")
  if not cv then return end
  local now = forge.time()
  if not gri and now - looked > 2 then   -- forge.all costs a few ms: look at most every two seconds
    looked = now
    gri = forge.all("DunDefGameReplicationInfo")[1]
  end
  if not gri then return end
  local ok, text = pcall(function() return string.format("Wave %d / %d", gri:get("WaveNumber"), gri:get("FinalWaveNumber")) end)
  if not ok then gri = nil return end   -- the handle died with the level
  local sc = forge.call(cv, "GetNudgedScaleTo768", 0.5) or 1
  forge.call(cv, "SetDrawColor", 255, 230, 140, 255)
  forge.call(cv, "SetPos", 20 * sc, 60 * sc)
  forge.call(cv, "DrawTextShadowed", text, false, sc * 0.8, sc * 0.8, false, false, WHITE, -1, -1, -1, -1)
end)
