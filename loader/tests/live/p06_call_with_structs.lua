local pass, total = 0, 0
local function check(name, cond, detail)
  total = total + 1
  if cond then pass = pass + 1; print("PASS " .. name) else print("FAIL " .. name .. (detail and (" -> " .. tostring(detail)) or "")) end
end
local function heroManager()
  local vp; for _, v in ipairs(forge.all("DunDefViewportClient")) do vp = v end
  return vp and vp:get("TheHeroManager")
end

-- p06: struct and list arguments for the game's own functions, a hook argument, and an out parameter written back.
local hm = heroManager()
local list = hm:array("CampaignLevelEntries")
-- struct handle as argument, a table copy of an entry as argument, and the table the game returns
local i5 = forge.call(hm, "GetIndexOfEntry", list[5])
local t5 = forge.call(hm, "GetCurrentCampaignLevelEntry")        -- may be an empty/zero struct outside a mission
check("handle argument", i5 == 4, i5)
check("a struct result is a table", type(t5) == "table" and t5.EntryIdentifierTag ~= nil, type(t5))
-- table argument built by hand: members left out are zero, so it matches nothing -> -1
local none = forge.call(hm, "GetIndexOfEntry", {EntryIdentifierTag = "NO_SUCH_ENTRY"})
check("table argument", none == -1, none)
local bad, err = pcall(forge.call, hm, "GetIndexOfEntry", {NoSuchMember = 1})
check("bad member raises an error before the call", not bad, err)
-- a hook that reads a struct argument: DunDefHeroManager.AddCampaignLevelEntry takes one. Register it from a mod file:
--   forge.hook("DunDefHeroManager.AddCampaignLevelEntry", function(call) local e = call:get("withEntry"); forge.log("adding", e.EntryIdentifierTag); e.MaxWaveOverride = 9; call:set("withEntry", e) end)
-- (p03 calls that function; the log line and the changed wave prove call:get/call:set on a struct. Not checked here.)
-- callx: return value then out parameters
local r = {forge.callx(hm, "GetIndexOfEntry", list[2])}
check("callx returns the value first", r[1] == 1, r[1])
-- equipment: a list argument (any function taking an array<int>) is not known for this game; use the Lua side only
print("RESULT p06: " .. pass .. "/" .. total .. " checks")
