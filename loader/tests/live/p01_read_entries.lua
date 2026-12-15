local pass, total = 0, 0
local function check(name, cond, detail)
  total = total + 1
  if cond then pass = pass + 1; print("PASS " .. name) else print("FAIL " .. name .. (detail and (" -> " .. tostring(detail)) or "")) end
end
local function heroManager()
  local vp; for _, v in ipairs(forge.all("DunDefViewportClient")) do vp = v end
  return vp and vp:get("TheHeroManager")
end

-- p01: read CampaignLevelEntries[1] and compare with the independent copy inside CampaignLevelEntryObjects[1]
local hm = heroManager()
local list = hm:array("CampaignLevelEntries")
check("list handle is an Array<CampaignLevelEntry>", tostring(list) == "Array<CampaignLevelEntry>", tostring(list))
check("# equals the old count", #list == hm:get("CampaignLevelEntries") and #list > 100, #list)
local e = list[1]
check("item is a struct handle", tostring(e) == "Struct<CampaignLevelEntry>", tostring(e))
print("tag", e.EntryIdentifierTag, "file", e.LevelFileName, "name", e.LevelFriendlyName)
print("MaxWaveOverride", e.MaxWaveOverride, "IsSpecialMission", e.IsSpecialMission, "GameInfoClassOverride", e.GameInfoClassOverride)
print("RecommendedHeroLevel", e.RecommendedHeroLevel, "ExperienceMultiplier", e.ExperienceMultiplier, "DunDefMaxPlayers", e.DunDefMaxPlayers)
check("tag is text", type(e.EntryIdentifierTag) == "string" and #e.EntryIdentifierTag > 0, e.EntryIdentifierTag)
check("bool members are booleans", type(e.IsSpecialMission) == "boolean" and type(e.AlwaysUnlocked) == "boolean")
check("int/float members are numbers", math.type(e.MaxWaveOverride) == "integer" and math.type(e.ExperienceMultiplier) == "float")
check("nested list handle", tostring(e.AdditionalUnlocks):find("^Array<") ~= nil and #e.AdditionalUnlocks >= 0, tostring(e.AdditionalUnlocks))
check("Vector2D member is a struct handle", tostring(e.OverlordMinXYBounds) == "Struct<Vector2D>", tostring(e.OverlordMinXYBounds))
check("members() lists the declared members", #e:members() > 60, #e:members())
-- the same entry through the object that keeps a copy of it
local objs = hm:list("CampaignLevelEntryObjects")
local o1 = objs[1]
local copy = o1:get("MyLevelEntry")
check("object's MyLevelEntry is a struct handle", tostring(copy) == "Struct<CampaignLevelEntry>", tostring(copy))
check("tag matches the object's own tag property", copy.EntryIdentifierTag == o1:get("EntryIdentifierTag"), copy.EntryIdentifierTag)
local same = 0
for i = 1, math.min(#list, #objs) do if list[i].EntryIdentifierTag == objs[i]:get("EntryIdentifierTag") then same = same + 1 end end
check("entries and entry objects line up", same == math.min(#list, #objs), same .. " of " .. math.min(#list, #objs))
-- snapshot through a function result: GetIndexOfEntry compares a whole struct member by member
local idx = forge.call(hm, "GetIndexOfEntry", list[5])
check("GetIndexOfEntry(entry 5 via handle) == 4", idx == 4, idx)
local tbl = forge.call(hm, "GetCurrentCampaignLevelEntry")
print("current entry (a table copy):", type(tbl), type(tbl) == "table" and tbl.EntryIdentifierTag or "")
print("RESULT p01: " .. pass .. "/" .. total .. " checks")
