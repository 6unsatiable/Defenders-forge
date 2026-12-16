-- Title: Look up templates without the cost
-- Level: advanced
-- What it does: "arch Orc" finds DunDefArchetypes.EnemyOrc. ForgeCache.find remembers the answer, because forge.find walks the whole object table.
-- Uses: forge.find, forge.command, forge.log, forge.time, ForgeCache.find, ForgeCache.put
local function lookup(path)
  if ForgeCache then return ForgeCache.find(path) end
  return forge.find(path)
end

forge.command("arch", function(args)
  local name = (args or ""):match("%S+") or "Orc"
  local path = "DunDefArchetypes.Enemy" .. name
  local t0 = forge.time()
  local obj = lookup(path)
  if not obj then forge.log(path .. " was not found") return end
  if ForgeCache then ForgeCache.put(path, obj) end
  forge.log(string.format("%s found in %.1f ms", path, (forge.time() - t0) * 1000))
end)
