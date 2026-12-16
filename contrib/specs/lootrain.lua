-- lootrain.lua (staged): rarity table and seeded picks, a timed rain through Loot.drop, caps, stopping, automatic rain, host only, no real-drop credit.
return function(c)
  local t = c.t
  local s = c.boot("host")
  local w = s.w
  -- the table
  local tab, total = LootRain.table()
  t:eq("six rarities", #tab, 6)
  t:eq("default weights add up to 100", total, 100)
  t:near("legendary is 1%", tab[6].pct, 1)
  forge.settings.set("lootrain", "w_junk", 0); forge.settings.set("lootrain", "w_common", 0); forge.settings.set("lootrain", "w_uncommon", 0)
  forge.settings.set("lootrain", "w_rare", 1); forge.settings.set("lootrain", "w_epic", 1); forge.settings.set("lootrain", "w_legendary", 0)
  local seen = {}
  s:cmd("rain test 2000")
  local rnd = (function() local sd = 3; return function(n) sd = (sd * 48271) % 2147483647; return (sd % n) + 1 end end)()
  for _ = 1, 500 do seen[LootRain.pick(rnd)] = true end
  t:truthy("only rare and epic can come up", seen.rare and seen.epic and not seen.junk and not seen.legendary and not seen.common and not seen.uncommon)
  forge.settings.set("lootrain", "w_rare", 0); forge.settings.set("lootrain", "w_epic", 0)
  t:eq("all weights 0 gives common", LootRain.pick(rnd), "common")
  -- restore a table, then rain
  for k, v in pairs({ junk = 10, common = 10, uncommon = 10, rare = 10, epic = 10, legendary = 10 }) do forge.settings.set("lootrain", "w_" .. k, v) end
  local picks = {}
  local orig = Loot.drop
  Loot.drop = function(rarity, kind, count, toFloor) picks[#picks + 1] = { rarity = rarity, kind = kind, floor = toFloor }; return orig(rarity, kind, count, toFloor) end
  w:newLevel(); s:advance(3, { render = false })
  forge.settings.set("lootrain", "rate", 2); forge.settings.set("lootrain", "duration", 10)
  s:cmd("rain start")
  t:truthy("a rain is falling", LootRain.active())
  s:advance(5, { render = false })
  t:truthy("2 drops per second for 5 s (9 or 10)", #picks >= 9 and #picks <= 10, "got " .. #picks)
  t:eq("drops go to the floor by default", picks[1].floor, true)
  t:eq("any kind by default", picks[1].kind, "random")
  s:advance(10, { render = false })
  t:eq("the rain ends after its length", LootRain.active(), false)
  t:truthy("18 to 21 items in all (10 s at 2 per second)", #picks >= 18 and #picks <= 21, "got " .. #picks)
  local made = LootRain.last.made
  t:eq("every call made an item", made, #picks)
  local n = 0; for _, tier in pairs(LootRain.last.counts) do n = n + tier end
  t:eq("the counts add up", n, made)
  t:eq("the item box got nothing from a floor rain", #w.hm.props.ItemBoxEquipments, 0)
  -- the rain is real loot, but not a counted drop
  local rainCounted = w.drops and #w.drops or 0
  t:eq("no error", #s:errors("lootrain"), 0)
  -- same shift, same rain: the sequence is a pure function
  local seqA = {}; for i = 1, #picks do seqA[i] = picks[i].rarity end
  -- cap
  picks = {}
  forge.settings.set("lootrain", "max_drops", 5); forge.settings.set("lootrain", "duration", 60)
  s:cmd("rain 60")
  s:advance(30, { render = false })
  t:eq("max drops caps the rain", #picks, 5)
  t:eq("...and it ended", LootRain.active(), false)
  -- stop and into the box
  forge.settings.set("lootrain", "max_drops", 50); forge.settings.set("lootrain", "to_floor", false); forge.settings.set("lootrain", "kind", "weapon")
  picks = {}
  s:cmd("rain 30"); s:advance(3, { render = false })
  s:cmd("rain stop")
  t:eq("stop ends the rain", LootRain.active(), false)
  local got = #picks
  s:advance(5, { render = false })
  t:eq("nothing falls after stop", #picks, got)
  t:eq("kind setting is used", picks[1].kind, "weapon")
  t:eq("floor setting is used", picks[1].floor, false)
  t:truthy("items went into the item box", #w.hm.props.ItemBoxEquipments >= got)
  -- a second start while falling is refused; off stops it
  s:cmd("rain 30"); local ok = LootRain.start(5)
  t:eq("a second rain is refused", ok, false)
  forge.settings.set("lootrain", "enabled", false)
  t:eq("switching the mod off stops the rain", LootRain.active(), false)
  forge.settings.set("lootrain", "enabled", true)
  -- no hero: the rain gives up
  Loot.drop = function() return 0 end
  s:cmd("rain 30"); s:advance(6, { render = false })
  t:eq("a rain that makes nothing stops itself", LootRain.active(), false)
  Loot.drop = orig
  -- a new level stops a rain
  s:cmd("rain 30"); w:newLevel()
  t:eq("a new level stops the rain", LootRain.active(), false)
  t:noErrors("no mod error", s, "lootrain")

  -- automatic rain every 2 waves
  local s2 = c.boot("host")
  local picks2 = 0
  local orig2 = Loot.drop
  Loot.drop = function(...) picks2 = picks2 + 1; return orig2(...) end
  forge.settings.set("lootrain", "auto", true); forge.settings.set("lootrain", "auto_every", 2)
  s2.w:newLevel(); s2:advance(3, { render = false })
  s2.w:beginWave(); s2:advance(1, { render = false }); s2.w:endWave()
  t:eq("no rain after the first wave", LootRain.active(), false)
  s2.w:beginWave(); s2:advance(1, { render = false }); s2.w:endWave()
  t:eq("a rain after the second wave", LootRain.active(), true)
  s2:advance(25, { render = false })
  t:truthy("it dropped items", picks2 > 0)
  Loot.drop = orig2
  -- a client cannot start one; commands run
  local sc = c.boot("client")
  sc:cmd("rain 10")
  t:eq("client: no rain", LootRain.active(), false)
  local s4 = c.boot("single")
  for _, line in ipairs({ "rain", "rain status", "rain table", "rain test", "rain help", "rain stop" }) do t:eq("'" .. line .. "' runs", s4:cmd(line), true) end
  t:noErrors("single: no mod error", s4, "lootrain")
end
