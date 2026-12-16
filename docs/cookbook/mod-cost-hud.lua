-- Title: What the mods cost, on the screen
-- Level: intermediate
-- What it does: shows the milliseconds per frame that all mods cost, and the three most expensive mods. The numbers are read once a second.
-- Uses: forge.after, forge.perf.snapshot, forge.time, forge.call (canvas), call:get
local WHITE = { r = 1, g = 1, b = 1, a = 1 }
local lines, at = {}, -10

local function refresh()
  local snap = forge.perf.snapshot()   -- without reset: other tools keep their measuring window
  lines = { string.format("mods %.2f ms / frame (game %.1f ms)", snap.totalMs, snap.frameMs) }
  local list = {}
  for _, m in ipairs(snap.mods) do list[#list + 1] = m end
  table.sort(list, function(a, b) return a.avgMs > b.avgMs end)
  for i = 1, math.min(3, #list) do lines[#lines + 1] = string.format("  %s %.2f ms (worst %.1f)", list[i].name, list[i].avgMs, list[i].maxMs) end
end

forge.after("DunDefViewportClient.PostRender", function(call)
  local cv = call:get("Canvas")
  if not cv then return end
  if forge.time() - at > 1 then at = forge.time(); refresh() end
  local sc = forge.call(cv, "GetNudgedScaleTo768", 0.5) or 1
  forge.call(cv, "SetDrawColor", 160, 220, 255, 255)
  for i, text in ipairs(lines) do
    forge.call(cv, "SetPos", 20 * sc, (120 + i * 18) * sc)
    forge.call(cv, "DrawTextShadowed", text, false, sc * 0.7, sc * 0.7, false, false, WHITE, -1, -1, -1, -1)
  end
end)
