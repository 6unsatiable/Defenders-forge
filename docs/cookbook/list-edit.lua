-- Title: Change a game list (every list method)
-- Level: advanced
-- What it does: "listtour yes" changes the length of the wave entry list and puts it back (set, add, insert, remove, resize), then reads it with list:list(). It touches live game memory for a moment and is not verified in the game: keep it away from a game you care about. list:clear() empties a list, so it is only mentioned here.
-- Uses: forge.all, forge.command, forge.log, obj:array, list:len, list:get, list:set, list:add, list:insert, list:remove, list:resize, list:list
forge.command("listtour", function(args)
  if (args or "") ~= "yes" then forge.log("listtour yes: add, insert and remove one entry and restore the list (not verified in the game)") return end
  local main = forge.all("Main")[1]
  if not main then forge.log("listtour: not in a level") return end
  local ok, list = pcall(function() return main:array("RegisteredEnemyWaveEntries") end)
  if not ok or list:len() < 1 then forge.log("listtour: needs Structs=1 and a level with wave entries") return end
  local n = list:len()
  local copy = list:get(1)
  list:set(1, copy)                       -- replace item 1 by itself (a handle of the same struct type is copied in)
  local at = list:add(copy)               -- append a copy, returns its index
  list:insert(1, list:get(at))            -- insert before item 1
  list:remove(1)                          -- delete it again (remove(i, count) deletes several)
  list:remove(list:len())                 -- and the appended one
  list:resize(n + 1)                      -- grow by one zeroed item ...
  list:resize(n)                          -- ... and cut it off
  forge.log(string.format("list had %d items, has %d, copied %d to a Lua table", n, list:len(), #list:list()))
end)
