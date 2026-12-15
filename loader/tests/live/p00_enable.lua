-- p00: is the switch on, do handles exist at all
local hm
for _, v in ipairs(forge.all("DunDefViewportClient")) do hm = v:get("TheHeroManager") end
print("hero manager:", tostring(hm))
local ok, err = pcall(function() return hm:array("CampaignLevelEntries") end)
print(ok and "structs are ON" or ("structs are OFF or broken: " .. tostring(err)))
if ok then print("entries:", #err, tostring(err), "count by the old call:", hm:get("CampaignLevelEntries")) end
