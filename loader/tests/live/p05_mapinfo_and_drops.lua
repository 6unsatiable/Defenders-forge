local pass, total = 0, 0
local function check(name, cond, detail)
  total = total + 1
  if cond then pass = pass + 1; print("PASS " .. name) else print("FAIL " .. name .. (detail and (" -> " .. tostring(detail)) or "")) end
end
local function heroManager()
  local vp; for _, v in ipairs(forge.all("DunDefViewportClient")) do vp = v end
  return vp and vp:get("TheHeroManager")
end

-- p05: lists inside a level's DunDefMapInfo and nested lists of structs in the hero manager. Needs a mission loaded.
local mi = forge.all("DunDefMapInfo")[1]
if not mi then print("FAIL no DunDefMapInfo: load a mission first"); return end
print("map info:", tostring(mi))
local maxEnemies = mi:array("MaximumNumberOfEnemies")      -- array<int>
print("MaximumNumberOfEnemies:", tostring(maxEnemies), #maxEnemies, table.concat(maxEnemies:list(), ","))
check("int list reads numbers", #maxEnemies == 0 or math.type(maxEnemies[1]) == "integer")
local drops = mi:array("AdditionalGlobalEquipmentDrops")    -- array<EquipmentDropEntry> (structs with an object ref and a list of objects)
print("AdditionalGlobalEquipmentDrops:", tostring(drops), #drops)
for i = 1, math.min(#drops, 3) do
  local d = drops[i]
  print(i, "weight", d.RelativeWeighting, "template", tostring(d.EquipmentTemplate), "alternates", #d.AlternateEquipmentTemplates, "difficulty", d.MinimumDifficulty)
end
check("struct list reads", tostring(drops):find("^Array<EquipmentDropEntry>") ~= nil, tostring(drops))
-- append, edit, read, remove (the level's own lists, restored at the end)
local old = #maxEnemies
maxEnemies:add(123); maxEnemies:add(456)
check("int list append", #maxEnemies == old + 2 and maxEnemies[old + 2] == 456)
maxEnemies:insert(1, 7)
check("int list insert", maxEnemies[1] == 7 and #maxEnemies == old + 3)
maxEnemies:remove(1); maxEnemies:remove(#maxEnemies); maxEnemies:remove(#maxEnemies)
check("int list back to the original length", #maxEnemies == old)
local n = #drops
drops:add()                                   -- a zeroed EquipmentDropEntry
drops[n + 1].RelativeWeighting = 2.5
drops[n + 1].MinimumDifficulty = 1
check("zeroed struct item then members", #drops == n + 1 and drops[n + 1].RelativeWeighting == 2.5 and drops[n + 1].MinimumDifficulty == 1 and drops[n + 1].EquipmentTemplate == nil)
check("its own nested list is empty and usable", #drops[n + 1].AlternateEquipmentTemplates == 0)
drops:remove(n + 1)
check("struct list back to the original length", #drops == n)
-- doubly nested: HeroManager.MissionCompletionEquipmentDropEntries[i].AdditionalDropEntries[j].EquipmentTemplate
local hm
for _, v in ipairs(forge.all("DunDefViewportClient")) do hm = v:get("TheHeroManager") end
local mc = hm:array("MissionCompletionEquipmentDropEntries")
print("MissionCompletionEquipmentDropEntries:", #mc)
if #mc > 0 then
  local sub = mc[1].AdditionalDropEntries
  print("  [1].MissionEntryTag", mc[1].MissionEntryTag, "AdditionalDropEntries", tostring(sub), #sub)
  if #sub > 0 then print("  [1][1].EquipmentTemplate", tostring(sub[1].EquipmentTemplate)) end
  check("nested list of struct list", tostring(sub):find("^Array<EquipmentDropEntry>") ~= nil)
end
print("RESULT p05: " .. pass .. "/" .. total .. " checks")
