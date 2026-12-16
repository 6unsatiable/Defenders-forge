-- Title: Copies and live handles of a struct
-- Level: advanced
-- What it does: "nest" reads your hero's location as a plain table (obj:get, a copy) and as a live handle (obj:struct, Structs=1), lists its members and writes one member back. Vector, Rotator and LinearColor come from obj:get as small tables; every other struct is a live handle when Structs=1. A member that is not a struct or a list raises an error when you ask for it as one.
-- Uses: forge.all, forge.command, forge.log, obj:get, obj:struct, struct:get, struct:set, struct:members, struct:struct, struct:array
forge.command("nest", function()
  local pc = forge.all("DunDefPlayerController")[1]
  local pawn = pc and pc:get("Pawn")
  if not pawn then forge.log("nest: no hero in a level") return end
  local copy = pawn:get("Location")      -- { x, y, z }: a copy, changing it changes nothing
  local ok, live = pcall(function() return pawn:struct("Location") end)   -- raises an error without Structs=1
  if not ok then forge.log("nest: turn on the Structs setting of the loader (" .. tostring(live) .. ")") return end
  forge.log(string.format("copy %.0f %.0f %.0f, live %.0f %.0f %.0f, members %s", copy.x, copy.y, copy.z,
    live:get("X"), live:get("Y"), live.Z, table.concat(live:members(), ",")))
  live:set("Z", live:get("Z"))           -- writes the same value back (also: live.Z = value)
  local isStruct = pcall(function() return live:struct("Z") end)
  local isList = pcall(function() return live:array("Z") end)
  forge.log("Z is a struct: " .. tostring(isStruct) .. ", a list: " .. tostring(isList))
end)
