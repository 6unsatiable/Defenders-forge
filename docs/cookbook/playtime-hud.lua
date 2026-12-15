-- Title: On-screen play timer
-- Level: intermediate
-- What it does: draws "Time 12:34" in the top left corner. "clock" shows or hides it.
-- Uses: forge.after, call:get, forge.call (canvas), forge.time, forge.command
local show = true
local t0 = forge.time()
local WHITE = { r = 1, g = 1, b = 1, a = 1 }

forge.after("DunDefViewportClient.PostRender", function(call)
  if not show then return end
  local cv = call:get("Canvas")
  if not cv then return end
  local sc = forge.call(cv, "GetNudgedScaleTo768", 0.5) or 1
  local secs = math.floor(forge.time() - t0)
  forge.call(cv, "SetDrawColor", 255, 230, 140, 255)
  forge.call(cv, "SetPos", 20 * sc, 20 * sc)
  forge.call(cv, "DrawTextShadowed", string.format("Time %d:%02d", secs // 60, secs % 60),
    false, sc * 0.8, sc * 0.8, false, false, WHITE, -1, -1, -1, -1)
end)

forge.command("clock", function()
  show = not show
  forge.log("clock " .. (show and "shown" or "hidden"))
end)
