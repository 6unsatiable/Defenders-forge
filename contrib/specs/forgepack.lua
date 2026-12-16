-- forgepack.lua (staged): items are created through the same calls as customitems, hero variants are written/removed as ForgeDefs data files,
-- rewards are host-only and follow the setting, the command and settings behave.
return function(c)
  local t = c.t
  local function boot(mode)
    local s = c.boot(mode)
    -- the templates the pack items are built on must be findable like in the game
    for _, p in ipairs({
        "DunDefEquipment.EquipmentSquire.BroadswordStyle1", "DunDefEquipment.EquipmentSquire.BroadswordStyle10", "DunDefEquipment.EquipmentSquire.BroadswordStyle4",
        "DunDefEquipment.EquipmentMage.MagicStaffStyle1", "DunDefEquipment.EquipmentMage.MagicStaffStyle5", "DunDefEquipment.EquipmentHuntress.CrossbowStyle1",
        "DunDefEquipment.EquipmentHuntress.CrossbowStyle4", "DunDefEquipment.EquipmentMonk.MonkSpearStyle1", "DunDefEquipment.EquipmentMonk.MonkSpearStyle5",
        "DunDefEquipment.EquipmentGeneric.BootsArmorBase_Chain", "DunDefEquipment.EquipmentGeneric.GauntletArmorBase_Chain", "DunDefEquipment.EquipmentGeneric.TorsoArmorBase_Chain",
        "DunDefEquipment_Familiars.Equipment_Familiar_Dragon", "DunDefEquipment_Familiars.Equipment_Familiar_Imp", "DunDefEquipment_Familiars.Equipment_Familiar_Hawk" }) do s:template(p, "Equipment", {}) end
    return s
  end
  local function boxCount(s) return #s.w.hm.props.ItemBoxEquipments end
  local function last(s) local l = s.w.hm.props.ItemBoxEquipments; return l[#l] end

  -- ---- host: give an item
  local s = boot("host")
  local w = s.w
  t:truthy("the pack command exists", s.cmds.pack ~= nil)
  t:eq("the mod is on by default", forge.settings.get("forgepack", "enabled"), true)
  local n0 = boxCount(s)
  s:cmd("pack give rustwatch_blade")
  t:eq("one item arrived in the item box", boxCount(s), n0 + 1)
  local it = last(s)
  t:eq("name", it.props.UserEquipmentName, "Rustwatch Blade")
  t:eq("max level", it.props.MaxEquipmentLevel, 12)
  t:eq("level", it.props.Level, 12)
  t:truthy("damage bonus set", (it.props.WeaponDamageBonus or 0) > 100)
  t:truthy("a stat slot was written", it.props.StatModifiers and (it.props.StatModifiers[1] or it.props.StatModifiers[0] or 0) > 0)
  t:truthy("colour set", it.props.PrimaryColorOverride ~= nil)
  s:cmd("pack give no_such_item")
  t:eq("an unknown key gives nothing", boxCount(s), n0 + 1)
  s:cmd("pack give ancestral_drake")
  t:eq("a familiar is created too", boxCount(s), n0 + 2)
  t:eq("...with its own name", last(s).props.UserEquipmentName, "Ancestral Drake")
  for _, line in ipairs({ "", "help", "list", "list legendary", "list weapon", "list nonsense", "status", "heroes", "bogus" }) do
    s:cmd("pack " .. line)
  end
  t:noErrors("host: commands raise nothing", s)

  -- ---- hero variants are data files for customheroes
  local names = ForgeDefs.list("heroes")
  local fg = 0
  for _, n in ipairs(names) do if n:match("^fg_") then fg = fg + 1 end end
  t:eq("six hero variants were written", fg, 6)
  local def = ForgeDefs.read("heroes", "fg_titan")
  t:truthy("a variant parses back", def and def.name == "Titan Heir" and def.size == 1.3 and def.pack == "forgepack")
  t:truthy("customheroes sees it", CustomHeroes.def("fg_titan") ~= nil)
  t:eq("the cooldown table survives", CustomHeroes.def("fg_stormcaller").cooldown["*"], 0.8)
  -- a file that is not ours is never overwritten or removed
  ForgeDefs.write("heroes", "fg_bulwark", { name = "Mine", hp = 2 })
  s:cmd("pack heroes install")
  t:eq("a foreign file with the same name is left alone", ForgeDefs.read("heroes", "fg_bulwark").name, "Mine")
  s:cmd("pack heroes remove")
  t:truthy("remove deletes only our files", ForgeDefs.read("heroes", "fg_bulwark") ~= nil and ForgeDefs.read("heroes", "fg_titan") == nil)
  forge.settings.set("forgepack", "heroes", false); forge.settings.set("forgepack", "heroes", true)
  t:truthy("switching the setting off and on installs them again", ForgeDefs.read("heroes", "fg_titan") ~= nil)
  forge.settings.set("forgepack", "enabled", false)
  t:truthy("disabling the pack removes the hero variants", ForgeDefs.read("heroes", "fg_titan") == nil and ForgeDefs.read("heroes", "fg_siegewright") == nil)
  forge.settings.set("forgepack", "enabled", true)
  t:truthy("enabling it again brings them back", ForgeDefs.read("heroes", "fg_siegewright") ~= nil)
  t:noErrors("host: heroes raise nothing", s)

  -- ---- rewards: every N finished waves, host only, rarity ceiling
  forge.settings.set("forgepack", "reward_every", 2)
  forge.settings.set("forgepack", "reward_max", "uncommon")
  local before = boxCount(s)
  for i = 1, 4 do w:beginWave(); s:advance(1, { render = false }); w:endWave(); s:advance(1, { render = false }) end
  t:eq("two rewards in four waves with reward_every = 2", boxCount(s) - before, 2)
  local box = w.hm.props.ItemBoxEquipments
  for i = before + 1, #box do
    local nm = box[i].props.UserEquipmentName
    t:truthy("reward has a pack name", nm ~= nil and nm ~= "")
  end
  forge.settings.set("forgepack", "reward_every", 0)
  local b2 = boxCount(s)
  for i = 1, 3 do w:beginWave(); s:advance(1, { render = false }); w:endWave(); s:advance(1, { render = false }) end
  t:eq("reward_every = 0 gives nothing", boxCount(s), b2)
  forge.settings.set("forgepack", "reward_every", 1)
  forge.settings.set("forgepack", "enabled", false)
  w:beginWave(); w:endWave(); s:advance(1, { render = false })
  t:eq("a disabled pack gives no rewards", boxCount(s), b2)
  t:noErrors("host: rewards raise nothing", s)
  -- the per-frame cost of the mod is nothing: it has no tick work (checked by modcheck as well)
  s:close()

  -- ---- client: the host's job is not done here
  local cl = boot("client")
  local cb = #cl.w.hm.props.ItemBoxEquipments
  cl:cmd("pack give rustwatch_blade")
  t:eq("a client cannot create items", #cl.w.hm.props.ItemBoxEquipments, cb)
  forge.settings.set("forgepack", "reward_every", 1)
  cl.w:beginWave(); cl.w:endWave(); cl:advance(1, { render = false })
  t:eq("a client gets no rewards", #cl.w.hm.props.ItemBoxEquipments, cb)
  t:noErrors("client: no errors", cl)
  cl:close()

  -- ---- no templates in the world (menu level): a clear message, no crash
  local m = c.boot("single")
  m:cmd("pack give dawnbreaker")
  t:noErrors("a missing template does not raise", m)
  m:close()
end
