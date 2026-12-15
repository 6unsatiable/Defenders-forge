-- Title: Skip story movies (with an allow list)
-- Level: beginner
-- What it does: cancels every movie the game plays except the ones named in `keep`.
-- Uses: forge.hook, call:get, call:block, forge.log
local keep = {
  -- ["TutorialMovie_PC"] = true,
}
local seen = {}

forge.hook("PlayMovie", function(call)
  local ok, name = pcall(function() return call:get("MovieName") end)
  name = ok and tostring(name) or "?"
  if keep[name] then return end
  call:block()
  if not seen[name] then
    seen[name] = true
    forge.log("Skipped movie: " .. name)
  end
end)
