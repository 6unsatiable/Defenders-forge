-- Forge content pack: 30 balanced custom items (weapons, armour, accessories, familiars) and 6 hero variants.
--   Status: tested in the game (docs/feature-matrix.md); equipping a pack item was not tried. The item creation path is the one customitems.lua uses.
--   Console:  pack list [rarity|kind]   pack give <key>   pack reward   pack heroes [install|remove]   pack status
--   Items are normal items once given (saved with the hero). Hero variants are written as ForgeMods\heroes\fg_*.lua (marked pack = "forgepack")
--   and picked up by customheroes.lua ("ch list", "ch use fg_titan"); switching the pack off removes exactly those files again.
--   Optional reward: every N finished waves the host gets one pack item (rarity grows with the waves; settings below). Host / single player only.
--   Data comes from contrib/packs/items.json and heroes.json; the block between the GEN markers is rewritten by: node tools/build-contrib.js
-- GEN:PACKDATA begin
local RARITIES = { "common", "uncommon", "rare", "epic", "legendary" }
local ITEMS = {
  { key = "rustwatch_blade", name = "Rustwatch Blade", rarity = "common", kind = "weapon", base = "DunDefEquipment.EquipmentSquire.BroadswordStyle1", lore = "A sentry sword, still sharp where it counts.", fields = { UserEquipmentName = "Rustwatch Blade", Level = 12, MaxEquipmentLevel = 12, WeaponDamageBonus = 133, StatModifiers = { [0] = 23 }, PrimaryColorOverride = { r = 0.8, g = 0.8, b = 0.8, a = 1 }, MinimumSellWorth = 1250, MaximumSellWorth = 1563 } },
  { key = "fieldhand_mallet", name = "Fieldhand Mallet", rarity = "common", kind = "weapon", base = "DunDefEquipment.EquipmentSquire.BroadswordStyle10", lore = "Built for fence posts. Works on goblins.", fields = { UserEquipmentName = "Fieldhand Mallet", Level = 10, MaxEquipmentLevel = 10, WeaponDamageBonus = 108, StatModifiers = { [2] = 27 }, PrimaryColorOverride = { r = 0.8, g = 0.8, b = 0.8, a = 1 }, MinimumSellWorth = 1080, MaximumSellWorth = 1350 } },
  { key = "ashwood_rod", name = "Ashwood Rod", rarity = "common", kind = "weapon", base = "DunDefEquipment.EquipmentMage.MagicStaffStyle1", lore = "Smells of woodsmoke.", fields = { UserEquipmentName = "Ashwood Rod", Level = 12, MaxEquipmentLevel = 12, WeaponDamageBonus = 116, StatModifiers = { [3] = 50 }, PrimaryColorOverride = { r = 0.8, g = 0.8, b = 0.8, a = 1 }, MinimumSellWorth = 1330, MaximumSellWorth = 1663 } },
  { key = "wayfarer_crossbow", name = "Wayfarer's Crossbow", rarity = "common", kind = "weapon", base = "DunDefEquipment.EquipmentHuntress.CrossbowStyle1", lore = "Light, quiet and always cocked.", fields = { UserEquipmentName = "Wayfarer's Crossbow", Level = 11, MaxEquipmentLevel = 11, WeaponDamageBonus = 123, StatModifiers = { [1] = 22 }, PrimaryColorOverride = { r = 0.8, g = 0.8, b = 0.8, a = 1 }, MinimumSellWorth = 1160, MaximumSellWorth = 1450 } },
  { key = "pilgrim_staff", name = "Pilgrim's Staff", rarity = "common", kind = "weapon", base = "DunDefEquipment.EquipmentMonk.MonkSpearStyle1", lore = "Walked a thousand miles.", fields = { UserEquipmentName = "Pilgrim's Staff", Level = 12, MaxEquipmentLevel = 12, WeaponDamageBonus = 130, StatModifiers = { [0] = 33 }, PrimaryColorOverride = { r = 0.8, g = 0.8, b = 0.8, a = 1 }, MinimumSellWorth = 1300, MaximumSellWorth = 1625 } },
  { key = "patchwork_boots", name = "Patchwork Boots", rarity = "common", kind = "armor", base = "DunDefEquipment.EquipmentGeneric.BootsArmorBase_Chain", lore = "More patch than boot.", fields = { UserEquipmentName = "Patchwork Boots", Level = 10, MaxEquipmentLevel = 10, StatModifiers = { [0] = 65, [1] = 65 }, PrimaryColorOverride = { r = 0.8, g = 0.8, b = 0.8, a = 1 }, MinimumSellWorth = 1040, MaximumSellWorth = 1300 } },
  { key = "gloamsteel_katana", name = "Gloamsteel Katana", rarity = "uncommon", kind = "weapon", base = "DunDefEquipment.EquipmentSquire.BroadswordStyle4", lore = "Forged in the hour between day and night.", fields = { UserEquipmentName = "Gloamsteel Katana", Level = 18, MaxEquipmentLevel = 18, WeaponDamageBonus = 332, StatModifiers = { [2] = 83 }, PrimaryColorOverride = { r = 0.3, g = 0.9, b = 0.35, a = 1 }, MinimumSellWorth = 3320, MaximumSellWorth = 4150 } },
  { key = "cobalt_warstaff", name = "Cobalt Warstaff", rarity = "uncommon", kind = "weapon", base = "DunDefEquipment.EquipmentMage.MagicStaffStyle5", lore = "Hums when mana runs high.", fields = { UserEquipmentName = "Cobalt Warstaff", Level = 18, MaxEquipmentLevel = 18, WeaponDamageBonus = 278, StatModifiers = { [3] = 86, [4] = 64 }, PrimaryColorOverride = { r = 0.3, g = 0.9, b = 0.35, a = 1 }, MinimumSellWorth = 3420, MaximumSellWorth = 4275 } },
  { key = "thornwhistle_repeater", name = "Thornwhistle Repeater", rarity = "uncommon", kind = "weapon", base = "DunDefEquipment.EquipmentHuntress.CrossbowStyle4", lore = "It whistles before it bites.", fields = { UserEquipmentName = "Thornwhistle Repeater", Level = 18, MaxEquipmentLevel = 18, WeaponDamageBonus = 325, StatModifiers = { [3] = 81 }, PrimaryColorOverride = { r = 0.3, g = 0.9, b = 0.35, a = 1 }, MinimumSellWorth = 3250, MaximumSellWorth = 4063 } },
  { key = "ironbark_spear", name = "Ironbark Spear", rarity = "uncommon", kind = "weapon", base = "DunDefEquipment.EquipmentMonk.MonkSpearStyle5", lore = "Grown, not forged.", fields = { UserEquipmentName = "Ironbark Spear", Level = 18, MaxEquipmentLevel = 18, WeaponDamageBonus = 293, StatModifiers = { [0] = 126 }, PrimaryColorOverride = { r = 0.3, g = 0.9, b = 0.35, a = 1 }, MinimumSellWorth = 3350, MaximumSellWorth = 4188 } },
  { key = "wardweaver_gauntlets", name = "Wardweaver Gauntlets", rarity = "uncommon", kind = "armor", base = "DunDefEquipment.EquipmentGeneric.GauntletArmorBase_Chain", lore = "Rune-stitched knuckles that steady a builder.", fields = { UserEquipmentName = "Wardweaver Gauntlets", Level = 16, MaxEquipmentLevel = 16, StatModifiers = { [6] = 298, [8] = 298 }, PrimaryColorOverride = { r = 0.3, g = 0.9, b = 0.35, a = 1 }, MinimumSellWorth = 2860, MaximumSellWorth = 3575 } },
  { key = "hollowbark_mantle", name = "Hollowbark Mantle", rarity = "uncommon", kind = "armor", base = "DunDefEquipment.EquipmentGeneric.TorsoArmorBase_Chain", lore = "Light as a leaf, tough as a trunk.", fields = { UserEquipmentName = "Hollowbark Mantle", Level = 18, MaxEquipmentLevel = 18, StatModifiers = { [0] = 290, [6] = 207 }, PrimaryColorOverride = { r = 0.3, g = 0.9, b = 0.35, a = 1 }, MinimumSellWorth = 3310, MaximumSellWorth = 4138 } },
  { key = "ember_sprite", name = "Ember Sprite", rarity = "uncommon", kind = "pet", base = "DunDefEquipment_Familiars.Equipment_Familiar_Imp", lore = "Warms towers, scorches nothing.", fields = { UserEquipmentName = "Ember Sprite", Level = 16, MaxEquipmentLevel = 16, StatModifiers = { [6] = 380, [9] = 253 }, PrimaryColorOverride = { r = 0.3, g = 0.9, b = 0.35, a = 1 }, MinimumSellWorth = 3040, MaximumSellWorth = 3800 } },
  { key = "cinder_hawk", name = "Cinder Hawk", rarity = "uncommon", kind = "pet", base = "DunDefEquipment_Familiars.Equipment_Familiar_Hawk", lore = "Hunts by firelight.", fields = { UserEquipmentName = "Cinder Hawk", Level = 18, MaxEquipmentLevel = 18, WeaponDamageBonus = 325, StatModifiers = { [0] = 81 }, PrimaryColorOverride = { r = 0.3, g = 0.9, b = 0.35, a = 1 }, MinimumSellWorth = 3250, MaximumSellWorth = 4063 } },
  { key = "duskfang_cleaver", name = "Duskfang Cleaver", rarity = "rare", kind = "weapon", base = "DunDefEquipment.EquipmentSquire.BroadswordStyle3", lore = "Two fangs of black glass along the spine.", fields = { UserEquipmentName = "Duskfang Cleaver", Level = 24, MaxEquipmentLevel = 24, WeaponDamageBonus = 733, StatModifiers = { [0] = 98, [2] = 147 }, PrimaryColorOverride = { r = 0.25, g = 0.55, b = 1, a = 1 }, MinimumSellWorth = 7820, MaximumSellWorth = 9775 } },
  { key = "stormcaller_staff", name = "Stormcaller Staff", rarity = "rare", kind = "weapon", base = "DunDefEquipment.EquipmentMage.MagicStaffStyle9", lore = "Every thunderclap tastes of iron.", fields = { UserEquipmentName = "Stormcaller Staff", Level = 24, MaxEquipmentLevel = 24, WeaponDamageBonus = 562, StatModifiers = { [3] = 187, [4] = 94, [5] = 94 }, PrimaryColorOverride = { r = 0.25, g = 0.55, b = 1, a = 1 }, MinimumSellWorth = 7500, MaximumSellWorth = 9375 } },
  { key = "windrazor_bow", name = "Windrazor Bow", rarity = "rare", kind = "weapon", base = "DunDefEquipment.EquipmentHuntress.CrossbowStyle7", lore = "Cuts the air before the arrow does.", fields = { UserEquipmentName = "Windrazor Bow", Level = 24, MaxEquipmentLevel = 24, WeaponDamageBonus = 677, StatModifiers = { [1] = 145, [3] = 145 }, PrimaryColorOverride = { r = 0.25, g = 0.55, b = 1, a = 1 }, MinimumSellWorth = 7740, MaximumSellWorth = 9675 } },
  { key = "moonlit_halberd", name = "Moonlit Halberd", rarity = "rare", kind = "weapon", base = "DunDefEquipment.EquipmentMonk.MonkSpearStyle9", lore = "Pale as a silver coin.", fields = { UserEquipmentName = "Moonlit Halberd", Level = 24, MaxEquipmentLevel = 24, WeaponDamageBonus = 649, StatModifiers = { [0] = 200, [2] = 150 }, PrimaryColorOverride = { r = 0.25, g = 0.55, b = 1, a = 1 }, MinimumSellWorth = 7990, MaximumSellWorth = 9988 } },
  { key = "bastion_helm", name = "Bastion Helm", rarity = "rare", kind = "armor", base = "DunDefEquipment.EquipmentGeneric.HelmetArmorBase_Plate", lore = "Gazes calmly back at the horde.", fields = { UserEquipmentName = "Bastion Helm", Level = 24, MaxEquipmentLevel = 24, StatModifiers = { [0] = 474, [6] = 474, [9] = 316 }, PrimaryColorOverride = { r = 0.25, g = 0.55, b = 1, a = 1 }, MinimumSellWorth = 7580, MaximumSellWorth = 9475 } },
  { key = "tidewalker_greaves", name = "Tidewalker Greaves", rarity = "rare", kind = "armor", base = "DunDefEquipment.EquipmentGeneric.BootsArmorBase_Plate", lore = "Never slip on wet stone.", fields = { UserEquipmentName = "Tidewalker Greaves", Level = 22, MaxEquipmentLevel = 22, StatModifiers = { [0] = 359, [1] = 359, [7] = 299 }, PrimaryColorOverride = { r = 0.25, g = 0.55, b = 1, a = 1 }, MinimumSellWorth = 7180, MaximumSellWorth = 8975 } },
  { key = "quiet_watch_visage", name = "Visage of the Quiet Watch", rarity = "rare", kind = "accessory", base = "DunDef_CDT_Update3.GargoyleMask.AccessoryEquipment_GargoyleMask", lore = "It never blinks, never sleeps.", fields = { UserEquipmentName = "Visage of the Quiet Watch", Level = 22, MaxEquipmentLevel = 22, StatModifiers = { [0] = 344, [4] = 258, [5] = 258 }, PrimaryColorOverride = { r = 0.25, g = 0.55, b = 1, a = 1 }, MinimumSellWorth = 6880, MaximumSellWorth = 8600 } },
  { key = "pearl_serpent", name = "Pearl Serpent", rarity = "rare", kind = "pet", base = "DunDefEquipment_Familiars.Equipment_Familiar_Serpent", lore = "Coiled round a stolen pearl.", fields = { UserEquipmentName = "Pearl Serpent", Level = 24, MaxEquipmentLevel = 24, WeaponDamageBonus = 726, StatModifiers = { [8] = 403 }, PrimaryColorOverride = { r = 0.25, g = 0.55, b = 1, a = 1 }, MinimumSellWorth = 7740, MaximumSellWorth = 9675 } },
  { key = "emberguard_cuirass", name = "Emberguard Cuirass", rarity = "epic", kind = "armor", base = "DunDefEquipment.EquipmentGeneric.TorsoArmorBase_Plate", lore = "Still warm from the forge.", fields = { UserEquipmentName = "Emberguard Cuirass", Level = 30, MaxEquipmentLevel = 30, StatModifiers = { [0] = 1283, [6] = 891, [9] = 535 }, PrimaryColorOverride = { r = 0.7, g = 0.3, b = 1, a = 1 }, MinimumSellWorth = 17110, MaximumSellWorth = 21388 } },
  { key = "emberguard_gauntlets", name = "Emberguard Gauntlets", rarity = "epic", kind = "armor", base = "DunDefEquipment.EquipmentGeneric.GauntletArmorBase_Plate", lore = "Grip of a smith, temper of a flame.", fields = { UserEquipmentName = "Emberguard Gauntlets", Level = 30, MaxEquipmentLevel = 30, StatModifiers = { [2] = 812, [5] = 406, [8] = 1354 }, PrimaryColorOverride = { r = 0.7, g = 0.3, b = 1, a = 1 }, MinimumSellWorth = 16240, MaximumSellWorth = 20300 } },
  { key = "skyreaver_griffon", name = "Skyreaver Griffon", rarity = "epic", kind = "pet", base = "DunDefEquipment_Familiars.Equipment_Familiar_Griffon", lore = "Dives faster than it can be seen.", fields = { UserEquipmentName = "Skyreaver Griffon", Level = 30, MaxEquipmentLevel = 30, WeaponDamageBonus = 1676, StatModifiers = { [0] = 210, [8] = 349 }, PrimaryColorOverride = { r = 0.7, g = 0.3, b = 1, a = 1 }, MinimumSellWorth = 16760, MaximumSellWorth = 20950 } },
  { key = "hollow_king_horns", name = "Horns of the Hollow King", rarity = "epic", kind = "accessory", base = "DunDef_CDT_Update3.GargoyleHorns.AccessoryEquipment_GargoyleHorns", lore = "A crown of the forgotten.", fields = { UserEquipmentName = "Horns of the Hollow King", Level = 28, MaxEquipmentLevel = 28, StatModifiers = { [0] = 656, [2] = 656, [4] = 562 }, PrimaryColorOverride = { r = 0.7, g = 0.3, b = 1, a = 1 }, MinimumSellWorth = 14990, MaximumSellWorth = 18738 } },
  { key = "wardens_brace", name = "Warden's Brace", rarity = "epic", kind = "accessory", base = "DunDef_CDT_Update3.GargoyleBracers.AccessoryEquipment_GargoyleBracers", lore = "Binds spells and oaths alike.", fields = { UserEquipmentName = "Warden's Brace", Level = 28, MaxEquipmentLevel = 28, StatModifiers = { [4] = 581, [5] = 774, [8] = 968 }, PrimaryColorOverride = { r = 0.7, g = 0.3, b = 1, a = 1 }, MinimumSellWorth = 15490, MaximumSellWorth = 19363 } },
  { key = "dawnbreaker", name = "Dawnbreaker", rarity = "legendary", kind = "weapon", base = "DunDefEquipment.EquipmentSquire.BroadswordStyle4", lore = "The sun does not wait for the brave. It follows them.", fields = { UserEquipmentName = "Dawnbreaker", Level = 36, MaxEquipmentLevel = 36, WeaponDamageBonus = 3421, StatModifiers = { [0] = 428, [2] = 428 }, PrimaryColorOverride = { r = 2, g = 1.1, b = 0.2, a = 1 }, MinimumSellWorth = 34220, MaximumSellWorth = 42775 } },
  { key = "archon_lexicon_staff", name = "Archon's Lexicon", rarity = "legendary", kind = "weapon", base = "DunDefEquipment.EquipmentMage.MagicStaffStyle1", lore = "Every page is a different storm.", fields = { UserEquipmentName = "Archon's Lexicon", Level = 36, MaxEquipmentLevel = 36, WeaponDamageBonus = 2436, StatModifiers = { [3] = 609, [4] = 508, [5] = 508 }, PrimaryColorOverride = { r = 2, g = 1.1, b = 0.2, a = 1 }, MinimumSellWorth = 32490, MaximumSellWorth = 40613 } },
  { key = "ancestral_drake", name = "Ancestral Drake", rarity = "legendary", kind = "pet", base = "DunDefEquipment_Familiars.Equipment_Familiar_Dragon", lore = "Remembers the first crystal.", fields = { UserEquipmentName = "Ancestral Drake", Level = 38, MaxEquipmentLevel = 38, WeaponDamageBonus = 3096, StatModifiers = { [0] = 442, [6] = 737, [8] = 737 }, PrimaryColorOverride = { r = 2, g = 1.1, b = 0.2, a = 1 }, MinimumSellWorth = 35380, MaximumSellWorth = 44225 } },
}
local HEROES = {
  { id = "fg_bulwark", name = "Bulwark", class = "Squire", hp = 1.35, taken = 0.85, damage = 0.85, speed = 0.92, size = 1.1, thp = 1.1, regen = 0.3, desc = "Squire variant: tough, slow, steady regeneration." },
  { id = "fg_stormcaller", name = "Stormcaller", class = "Apprentice", hp = 0.8, mana = 1.5, damage = 1.15, cooldown = { ["*"] = 0.8 }, desc = "Apprentice variant: big mana pool and fast ability cycling, fragile." },
  { id = "fg_skirmisher", name = "Skirmisher", class = "Huntress", hp = 0.85, speed = 1.2, damage = 1.05, size = 0.92, cooldown = { ["*"] = 0.9 }, desc = "Huntress variant: quick and small, hits a little harder." },
  { id = "fg_windwalker", name = "Windwalker", class = "Monk", hp = 0.95, speed = 1.15, taken = 0.95, regen = 0.4, cooldown = { ["*"] = 0.85 }, desc = "Monk variant: fast, recovers health, short cooldowns." },
  { id = "fg_siegewright", name = "Siegewright", hp = 0.9, damage = 0.8, speed = 0.95, tdamage = 1.5, thp = 1.4, desc = "Builder variant (choose with: ch use fg_siegewright): weak in melee, towers are much stronger." },
  { id = "fg_titan", name = "Titan Heir", hp = 1.5, damage = 1.1, speed = 0.8, size = 1.3, cooldown = { ["*"] = 1.15 }, mana = 0.9, desc = "Giant variant (choose with: ch use fg_titan): huge, strong, slow, slow abilities." },
}
-- GEN:PACKDATA end

local MOD = "forgepack"
local S = forge.settings
S.declare(MOD, {
  enabled      = { type = "bool", default = true, label = "Content pack", order = 1, desc = "Off: hero variants are taken out again and rewards stop (items already given stay)" },
  heroes       = { type = "bool", default = true, label = "Install hero variants", order = 2, desc = "Writes the pack's hero profiles to ForgeMods\\heroes for the Custom heroes mod" },
  reward_every = { type = "int", default = 0, min = 0, max = 10, step = 1, label = "Item reward every N waves", order = 3, desc = "0 = off. The host gets one pack item after every N-th finished wave" },
  reward_max   = { type = "choice", default = "epic", options = RARITIES, label = "Highest reward rarity", order = 4, desc = "Rewards never exceed this rarity; the ceiling rises with the waves" },
  banner       = { type = "bool", default = true, label = "Show a line when an item is given", order = 5, desc = "A short message on screen when a pack item is created" },
  auto_class   = { type = "bool", default = false, label = "Variants apply to their class by themselves", order = 6, desc = "Off: choose a variant yourself (ch use fg_bulwark). On: Custom heroes picks it for every Squire, Apprentice, Huntress or Monk" },
}, { label = "Content pack" })
local function opt(k) return S.get(MOD, k) end

local function try(f, d) local ok, v = pcall(f); if ok and v ~= nil then return v end return d end
local function say(t) forge.log(t) end
local function flash(t) if opt("banner") and ForgeMenu and ForgeMenu.flash then pcall(ForgeMenu.flash, t) end end

-- ------------------------------------------------------------------ catalog
local byKey, byRarity, order = {}, {}, {}
for _, r in ipairs(RARITIES) do byRarity[r] = {} end
for _, it in ipairs(ITEMS) do
  byKey[it.key] = it; order[#order + 1] = it.key
  local list = byRarity[it.rarity]; if list then list[#list + 1] = it end
end
local function rarityIndex(r) for i, n in ipairs(RARITIES) do if n == r then return i end end return 1 end

-- ------------------------------------------------------------------ giving an item (same calls as customitems.lua)
local FIELD_ORDER = { "UserEquipmentName", "MaxEquipmentLevel", "Level", "WeaponDamageBonus", "WeaponDamageMultiplier", "WeaponAltDamageBonus",
  "WeaponAdditionalDamageAmount", "PrimaryColorOverride", "MinimumSellWorth", "MaximumSellWorth" }
local function localPC()
  return (ForgeNet and ForgeNet.localPC and ForgeNet.localPC()) or (ForgeNet and ForgeNet.first and ForgeNet.first("DunDefPlayerController"))
end
local function giveItem(def)
  local pc = localPC()
  local pawn = pc and try(function() return pc:get("Pawn") end)
  if not pawn then return nil, "no hero in a level (go into a map first)" end
  local tmpl = forge.find(def.base)
  if not tmpl then return nil, "template not found: " .. def.base end
  local hm = forge.call(pc, "GetHeroManager")
  -- a pack item is not a drop the game gave: the progression mods must not count it (same flag the loot mod uses)
  local making = Loot and Loot.making
  if Loot then Loot.making = true end
  local okc, drop = pcall(function() return hm and forge.call(hm, "ServerCreateDroppedEquipment", tmpl, pawn, 0.01, true) end)
  if Loot then Loot.making = making end
  if not okc then return nil, "creation failed: " .. tostring(drop) end
  if not drop then return nil, "the game refused to create the item" end
  local obj = drop:get("MyEquipmentObject")
  if not obj then return nil, "item has no object" end
  local f = def.fields
  for _, k in ipairs(FIELD_ORDER) do
    if f[k] ~= nil then
      local ok, err = pcall(function() obj:set(k, f[k]) end)
      if not ok then say("forgepack: could not set " .. k .. ": " .. tostring(err)) end
    end
  end
  for i, n in pairs(f.StatModifiers or {}) do
    local ok, err = pcall(function() obj:set("StatModifiers[" .. i .. "]", n) end)
    if not ok then say("forgepack: could not set StatModifiers[" .. tostring(i) .. "]: " .. tostring(err)) end
  end
  forge.call(drop, "Server_Activate", pc, true, 0)
  return obj
end
local function give(key)
  local def = byKey[key]
  if not def then return false, "no pack item called " .. tostring(key) .. " (try: pack list)" end
  if ForgeNet and not ForgeNet.hostOnly("Content pack") then return false, "only the host can create items" end
  local ok, obj, err = pcall(giveItem, def)
  if not ok then return false, "item failed: " .. tostring(obj) end
  if not obj then return false, "item failed: " .. tostring(err) end
  say("forgepack: gave " .. def.name .. " (" .. def.rarity .. ")")
  flash("Item: " .. def.name .. " (" .. def.rarity .. ")")
  return true, def
end

-- ------------------------------------------------------------------ rewards
local wavesDone = 0
local function pickReward(ceilIdx)
  local tier = ceilIdx
  while tier > 1 and math.random() < 0.5 do tier = tier - 1 end
  local list = byRarity[RARITIES[tier]]
  if not list or #list == 0 then list = ITEMS end
  return list[math.random(1, #list)]
end
local function rewardNow()
  local every = opt("reward_every")
  local top = rarityIndex(opt("reward_max"))
  local ceil = math.min(top, 1 + math.floor(math.max(0, wavesDone - 1) / math.max(1, every * 2)))
  local it = pickReward(ceil)
  if not it then return false, "the pack has no items" end
  return give(it.key)
end
forge.after("DunDefGameReplicationInfo.PostBeginPlay", function() wavesDone = 0 end)
forge.after("DunDefGameReplicationInfo.EndedCombatPhase", function()
  local ok, err = pcall(function()
    if not opt("enabled") or opt("reward_every") <= 0 then return end
    if ForgeNet and not ForgeNet.isHost() then return end
    wavesDone = wavesDone + 1
    if wavesDone % opt("reward_every") == 0 then local ok, why = rewardNow(); if not ok then say("forgepack: reward: " .. tostring(why)) end end
  end)
  if not ok then say("forgepack: wave hook: " .. tostring(err)) end
end)

-- ------------------------------------------------------------------ hero variants (data files for customheroes.lua)
local function heroFileData(h)
  local d = { pack = MOD }
  for k, v in pairs(h) do if k ~= "id" and (k ~= "class" or opt("auto_class")) then d[k] = v end end
  return d
end
local function installHeroes()
  if not ForgeDefs then return 0, "ForgeDefs is not loaded" end
  local n = 0
  for _, h in ipairs(HEROES) do
    local cur = ForgeDefs.read("heroes", h.id)
    if cur and cur.pack ~= MOD then say("forgepack: heroes\\" .. h.id .. ".lua exists and is not ours; left alone")
    else
      local ok, why = ForgeDefs.write("heroes", h.id, heroFileData(h))
      if ok then n = n + 1 else say("forgepack: could not write heroes\\" .. h.id .. ".lua: " .. tostring(why)) end
    end
  end
  if CustomHeroes and CustomHeroes.reload then pcall(CustomHeroes.reload) end
  return n
end
local function removeHeroes()
  if not ForgeDefs then return 0 end
  local n = 0
  for _, h in ipairs(HEROES) do
    local cur = ForgeDefs.read("heroes", h.id)
    if cur and cur.pack == MOD and ForgeDefs.remove("heroes", h.id) then n = n + 1 end
  end
  if CustomHeroes and CustomHeroes.reload then pcall(CustomHeroes.reload) end
  return n
end
local function heroesInstalled()
  if not ForgeDefs then return 0 end
  local n = 0
  for _, h in ipairs(HEROES) do local cur = ForgeDefs.read("heroes", h.id); if cur and cur.pack == MOD then n = n + 1 end end
  return n
end
local function syncHeroes()
  if opt("enabled") and opt("heroes") then installHeroes() else removeHeroes() end
end
pcall(syncHeroes)
S.onchange(MOD, function(key, new)
  if key == "enabled" or key == "heroes" or key == "auto_class" then pcall(syncHeroes) end
  if key == "enabled" and not new then wavesDone = 0 end
end)

-- ------------------------------------------------------------------ console
local function listItems(filter)
  local names = {}
  for _, key in ipairs(order) do
    local it = byKey[key]
    if not filter or filter == "" or it.rarity == filter or it.kind == filter then names[#names + 1] = key .. " (" .. it.rarity .. " " .. it.kind .. ")" end
  end
  say(#names > 0 and ("pack items: " .. table.concat(names, ", ")) or "no items match (rarities: " .. table.concat(RARITIES, ", ") .. "; kinds: weapon, armor, accessory, pet)")
end
forge.command("pack", function(args)
  local a, b = (args or ""):match("^%s*(%S*)%s*(%S*)")
  a = (a or ""):lower()
  if a == "" or a == "help" then say("pack list [rarity|kind] | pack give <key> | pack reward | pack heroes [install|remove] | pack status")
  elseif a == "list" then listItems(b)
  elseif a == "give" then local ok, why = give(b); if not ok then say(tostring(why)) end
  elseif a == "reward" then
    if ForgeNet and not ForgeNet.hostOnly("Content pack") then return end
    local ok, why = rewardNow(); if not ok then say(tostring(why)) end
  elseif a == "heroes" then
    if b == "remove" then say("removed " .. removeHeroes() .. " hero variant file(s)")
    elseif b == "install" then say("installed " .. tostring((installHeroes())) .. " hero variant file(s) (use: ch list)")
    else say("hero variants installed: " .. heroesInstalled() .. " of " .. #HEROES .. " (pack heroes install | remove)") end
  elseif a == "status" then
    say("content pack: " .. (opt("enabled") and "on" or "off") .. ", " .. #ITEMS .. " items, " .. heroesInstalled() .. "/" .. #HEROES .. " hero variants installed, reward every " .. opt("reward_every") .. " wave(s)")
  else say("unknown pack command (try: pack help)") end
end)

-- ------------------------------------------------------------------ Forge menu
local function onForgeMenu(fn) if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end end
onForgeMenu(function() ForgeMenu.page("Content pack", function()
  local rows = {
    { label = function() return "Content pack: " .. (opt("enabled") and "ON" or "off") end, enter = function() S.set(MOD, "enabled", not opt("enabled")) end },
    { label = function() return "Hero variants: " .. (heroesInstalled() > 0 and "installed" or "not installed") end,
      enter = function() S.set(MOD, "heroes", not opt("heroes")); if opt("enabled") then pcall(syncHeroes) end end,
      hint = function() return "Custom heroes profiles fg_*: use them with 'ch use <name>'" end },
    { label = function() return "Give a reward item now" end, enter = function() local ok, why = rewardNow(); if not ok then say(tostring(why)) end end },
  }
  for _, r in ipairs(RARITIES) do
    local title = r:sub(1, 1):upper() .. r:sub(2)
    rows[#rows + 1] = { header = title, label = function() return title end }
    for _, it in ipairs(byRarity[r]) do
      rows[#rows + 1] = { label = function() return it.name .. " (" .. it.kind .. ", level " .. it.fields.MaxEquipmentLevel .. ")" end,
        hint = function() return it.lore end, enter = function() local ok, why = give(it.key); if not ok then say(tostring(why)) end end }
    end
  end
  return rows
end, { group = "Gameplay", info = "Custom items and hero variants" }) end)

