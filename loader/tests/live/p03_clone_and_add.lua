local pass, total = 0, 0
local function check(name, cond, detail)
  total = total + 1
  if cond then pass = pass + 1; print("PASS " .. name) else print("FAIL " .. name .. (detail and (" -> " .. tostring(detail)) or "")) end
end
local function heroManager()
  local vp; for _, v in ipairs(forge.all("DunDefViewportClient")) do vp = v end
  return vp and vp:get("TheHeroManager")
end

-- p03: append an entry cloned from entry 1 (list grows through the engine allocator), then hand the game one through its own
-- AddCampaignLevelEntry, then clean up. The new entries show up in the mission list ("maps" command).
local hm = heroManager()
local list = hm:array("CampaignLevelEntries")
local objs = hm:array("CampaignLevelEntryObjects")
local n0, o0 = #list, #objs
local i = list:add(list[1])
check("one more entry", #list == n0 + 1 and i == n0 + 1, #list)
local c = list[i]
c.EntryIdentifierTag = "FORGEPROBE1"
c.LevelFriendlyName = "Forge probe 1"
check("clone has its own tag", c.EntryIdentifierTag == "FORGEPROBE1" and list[1].EntryIdentifierTag ~= "FORGEPROBE1")
check("clone kept the other members", c.LevelFileName == list[1].LevelFileName and c.MaxWaveOverride == list[1].MaxWaveOverride)
check("the game finds the clone by value", forge.call(hm, "GetIndexOfEntry", c) == i - 1, forge.call(hm, "GetIndexOfEntry", c))
for k = 1, 40 do list:add(list[1]) end   -- force the engine to move the buffer a few times
check("handle survives list growth", c.EntryIdentifierTag == "FORGEPROBE1" and list[i].EntryIdentifierTag == "FORGEPROBE1")
list:resize(n0 + 1)
-- the game's own add function with a table (members not given are zero)
forge.call(hm, "AddCampaignLevelEntry", {EntryIdentifierTag = "FORGEPROBE2", LevelFileName = list[1].LevelFileName, LevelFriendlyName = "Forge probe 2", MaxWaveOverride = 5, AlwaysUnlocked = true})
check("AddCampaignLevelEntry grew both lists", #list == n0 + 2 and #objs == o0 + 1, #list .. "/" .. #objs)
check("the new object carries the tag", objs[#objs]:get("EntryIdentifierTag") == "FORGEPROBE2", objs[#objs]:get("EntryIdentifierTag"))
check("and the new entry too", list[#list].EntryIdentifierTag == "FORGEPROBE2" and list[#list].MaxWaveOverride == 5)
-- the old list reader sees the new object (legacy API still fine)
local found = false
for _, o in ipairs(hm:list("CampaignLevelEntryObjects")) do if o:get("EntryIdentifierTag") == "FORGEPROBE2" then found = true end end
check("legacy list() sees it", found)
print("RESULT p03: " .. pass .. "/" .. total .. " checks (run p03_cleanup next)")
