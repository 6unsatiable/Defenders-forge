-- removes everything p03 added
local vp; for _, v in ipairs(forge.all("DunDefViewportClient")) do vp = v end
local hm = vp:get("TheHeroManager")
local list = hm:array("CampaignLevelEntries")
local objs = hm:array("CampaignLevelEntryObjects")
for i = #list, 1, -1 do local t = list[i].EntryIdentifierTag; if t == "FORGEPROBE1" or t == "FORGEPROBE2" then list:remove(i) end end
for i = #objs, 1, -1 do local t = objs[i]:get("EntryIdentifierTag"); if t == "FORGEPROBE1" or t == "FORGEPROBE2" then objs:remove(i) end end
print("entries now", #list, "objects now", #objs)
