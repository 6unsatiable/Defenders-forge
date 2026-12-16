-- Title: Measure text with out parameters
-- Level: advanced
-- What it does: "textsize hello" logs how wide and high the canvas draws that text. forge.callx returns the result followed by every out parameter (XL and YL here); it needs Structs=1 in forge.ini. The call runs once, inside PostRender where a canvas exists.
-- Uses: forge.callx, forge.after, forge.command, forge.log, call:get
local want

forge.command("textsize", function(args)
  want = (args or ""):match("%S.*") or "hello"
end)

forge.after("DunDefViewportClient.PostRender", function(call)
  if not want then return end
  local text = want
  want = nil
  local cv = call:get("Canvas")
  local r = table.pack(pcall(forge.callx, cv, "TextSize", text, 0, 0))   -- ok, result (nil: the function returns nothing), XL, YL
  forge.log(r[1] and string.format("%q is %.1f x %.1f at scale 1", text, r[3] or 0, r[4] or 0) or ("textsize: " .. tostring(r[2])))
end)
