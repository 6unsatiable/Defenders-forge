local pass, total = 0, 0
local function check(name, cond, detail)
  total = total + 1
  if cond then pass = pass + 1; print("PASS " .. name) else print("FAIL " .. name .. (detail and (" -> " .. tostring(detail)) or "")) end
end
local function heroManager()
  local vp; for _, v in ipairs(forge.all("DunDefViewportClient")) do vp = v end
  return vp and vp:get("TheHeroManager")
end

-- p02: change a member through a handle, read it back through three routes, restore it
local hm = heroManager()
local list = hm:array("CampaignLevelEntries")
local e = list[3]
local old = e.MaxWaveOverride
local oldName = e.LevelFriendlyName
e.MaxWaveOverride = old + 7
check("read back through the same handle", e.MaxWaveOverride == old + 7, e.MaxWaveOverride)
check("read back through a fresh handle", hm:array("CampaignLevelEntries")[3].MaxWaveOverride == old + 7)
check("read back through h:list", hm:list("CampaignLevelEntries")[3]:get("MaxWaveOverride") == old + 7)
e:set("IsSpecialMission", not e.IsSpecialMission)
check("a bool member flips alone", e.MaxWaveOverride == old + 7)
e:set("IsSpecialMission", not e.IsSpecialMission)
e.LevelFriendlyName = "Forge probe name \xC3\xA9"
check("text round trip", e.LevelFriendlyName == "Forge probe name \xC3\xA9", e.LevelFriendlyName)
-- all-or-nothing table set
local ok, err = pcall(function() e:set("MaxWaveOverride", 1); hm:set("CampaignLevelEntries", nil) end)
check("a bad value raises a Lua error (no crash)", not ok, err)
local before = e.MaxWaveOverride
local ok2, err2 = pcall(function() list:set(3, {MaxWaveOverride = 99, NoSuchMember = 1}) end)
check("unknown member rejected, nothing written", (not ok2) and e.MaxWaveOverride == before, err2)
e.MaxWaveOverride = old; e.LevelFriendlyName = oldName
check("restored", e.MaxWaveOverride == old and e.LevelFriendlyName == oldName)
print("RESULT p02: " .. pass .. "/" .. total .. " checks")
