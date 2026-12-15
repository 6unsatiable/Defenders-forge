local pass, total = 0, 0
local function check(name, cond, detail)
  total = total + 1
  if cond then pass = pass + 1; print("PASS " .. name) else print("FAIL " .. name .. (detail and (" -> " .. tostring(detail)) or "")) end
end
local function heroManager()
  local vp; for _, v in ipairs(forge.all("DunDefViewportClient")) do vp = v end
  return vp and vp:get("TheHeroManager")
end

-- p04: HeroEquipment struct members and EquipmentNetInfo from GetNetInfo(). Needs at least one equipment object (a hero in
-- a lobby/mission); the first one found is used. Read-only except a value that is put back.
local eq
for _, e in ipairs(forge.all("HeroEquipment")) do eq = e; break end
if not eq then print("FAIL no HeroEquipment object is loaded: start a hero first"); return end
print("equipment:", tostring(eq))
local info = forge.call(eq, "GetNetInfo")     -- a table copy of the struct
check("GetNetInfo returns a table", type(info) == "table", type(info))
print("Level", info.Level, "WeaponDamageBonus", info.WeaponDamageBonus, "MinimumSellWorth", info.MinimumSellWorth, "Name", info.UserEquipmentName)
check("fixed array DamageReductions is a sequence of 4 tables", type(info.DamageReductions) == "table" and #info.DamageReductions == 4 and type(info.DamageReductions[1]) == "table")
check("fixed array StatModifiers holds 11 numbers", type(info.StatModifiers) == "table" and #info.StatModifiers == 11 and type(info.StatModifiers[1]) == "number")
check("colour member is a plain table", type(info.PrimaryColorOverride) == "table" and info.PrimaryColorOverride.r ~= nil)
check("EquipmentTemplate is an object or nil", info.EquipmentTemplate == nil or tostring(info.EquipmentTemplate):find("'") ~= nil)
-- hand the same struct back to the game: it must still match this equipment, and not after changing the id
local same = forge.call(eq, "MatchesEquipmentIDNetInfo", info)
check("MatchesEquipmentIDNetInfo(info) is true", same == true, same)
info.EquipmentID1 = info.EquipmentID1 + 1
local diff = forge.call(eq, "MatchesEquipmentIDNetInfo", info)
check("and false after changing EquipmentID1", diff == false, diff)
-- DamageReductions as a member of the struct inside the object (declared on the class or only in the struct: try both)
local ok, dr = pcall(function() return eq:get("DamageReductions[0]") end)
if ok then
  print("class member DamageReductions[0]:", tostring(dr), dr.PercentageReduction, dr.ForDamageType)
  local old = dr.PercentageReduction
  dr.PercentageReduction = old + 3
  check("DamageReductions[0] write/read back", eq:get("DamageReductions[0]").PercentageReduction == old + 3)
  dr.PercentageReduction = old
  check("restored", eq:get("DamageReductions[0]").PercentageReduction == old)
else
  print("no class member DamageReductions (" .. tostring(dr) .. "); it only exists inside EquipmentNetInfo")
end
print("RESULT p04: " .. pass .. "/" .. total .. " checks")
