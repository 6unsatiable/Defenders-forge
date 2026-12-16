-- Title: Read wave entries with list and struct handles
-- Level: advanced
-- What it does: "entries" prints the game's list of enemy groups (Structs=1 in forge.ini). "entrydouble" doubles NumberOfEnemies of every entry of the current level through struct handles. It changes live game data until the level ends and is not verified in the game.
-- Uses: forge.all, forge.command, forge.log, obj:array, obj:list, list:len, list:get, list:list, struct:get, struct:set, struct:members, struct:list
local function entries()
  local main = forge.all("Main")[1]
  if not main then return nil, "not in a level" end
  local ok, list = pcall(function() return main:array("RegisteredEnemyWaveEntries") end)   -- raises an error without Structs=1
  if not ok then return nil, "turn on the Structs setting of the loader: " .. tostring(list) end
  return list
end

forge.command("entries", function()
  local list, why = entries()
  if not list then forge.log("entries: " .. why) return end
  forge.log(list:len() .. " entries, members: " .. table.concat(list:get(1):members(), ", "))
  for i = 1, list:len() do
    local e = list:get(i)                        -- a live struct handle
    forge.log(string.format("%d: x%s from wave %s to %s", i, tostring(e:get("NumberOfEnemies")), tostring(e.MinimumMasterWaveForThisGroup), tostring(e.MaximumMasterWaveForThisGroup)))
  end
  local main = forge.all("Main")[1]
  forge.log("list:list() copies the handles into a Lua table: " .. #list:list() .. "; the first one lists " .. #list:get(1):list() .. " members; obj:list gives " .. #main:list("RegisteredEnemyWaveEntries") .. " items")
end)

forge.command("entrydouble", function()
  local list, why = entries()
  if not list then forge.log("entrydouble: " .. why) return end
  for i = 1, list:len() do
    local e = list:get(i)
    e:set("NumberOfEnemies", e:get("NumberOfEnemies") * 2)
  end
  forge.log("doubled " .. list:len() .. " entries")
end)
