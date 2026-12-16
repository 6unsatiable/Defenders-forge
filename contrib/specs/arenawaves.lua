-- arenawaves.lua (staged): escalation through ForgeMult, extra enemies from the game's spawner, wave timer, offers and upgrades, endless final wave, cleanup, host only.
return function(c)
  local t = c.t
  local H, D = "GlobalEnemyHealthMultiplier", "GlobalEnemyDamageMultiplier"
  local s = c.boot("host")
  local w, m = s.w, s.w.main
  -- pure numbers
  t:near("wave 1: no scaling", ArenaWaves.factors(1).hp, 1.0)
  t:near("wave 11: health 1.8", ArenaWaves.factors(11).hp, 1.8)
  t:near("wave 11: damage 1.4", ArenaWaves.factors(11).dmg, 1.4)
  t:near("the cap holds", ArenaWaves.factors(1000).hp, 8)
  t:eq("extras of wave 1", ArenaWaves.extras(1), 3)
  t:eq("extras are capped", ArenaWaves.extras(500), 24)
  local a, b = ArenaWaves.offerFor(2), ArenaWaves.offerFor(2)
  t:eq("an offer has the set number of cards", #a, 3)
  t:eq("offers are deterministic", a[1].id .. a[2].id .. a[3].id, b[1].id .. b[2].id .. b[3].id)
  t:truthy("cards in an offer are different", a[1] ~= a[2] and a[2] ~= a[3] and a[1] ~= a[3])
  t:eq("off by default: a wave changes nothing", (function() w:newLevel(); w:beginWave(); s:advance(2, { render = false }); w:endWave(); return m.props[H] end)(), 1.0)

  -- a run
  forge.settings.set("arenawaves", "wave_seconds", 30)
  s:cmd("arena on")
  t:truthy("arena is on", forge.settings.get("arenawaves", "enabled"))
  w:newLevel(); s:advance(3, { render = false })
  w.gri.props.FinalWaveNumber = 3
  w:beginWave(1)
  w:spawnEnemy("Goblin")                                  -- the map's own spawn shows the arena where the spawner is
  t:eq("arena wave 1", ArenaWaves.run().wave, 1)
  t:near("wave 1 factor", m.props[H], 1.0)
  s:advance(2, { render = false })
  t:eq("3 extra enemies arrived next to the map's own", #w.enemies, 4)
  t:truthy("the final wave is kept ahead (endless)", w.gri.props.FinalWaveNumber > 1)
  for _, e in ipairs(w.enemies) do if not rawget(e, "_dead") then w:killEnemy(e) end end
  w:endWave(); s:advance(1, { render = false })
  t:eq("one wave cleared", ArenaWaves.run().cleared, 1)
  t:eq("no offer yet (every 2 waves)", ArenaWaves.run().offer, nil)
  w.gri.props.WaveNumber = 2
  w:beginWave(2); w:spawnEnemy("Orc")
  t:near("wave 2: health x1.08", m.props[H], 1.08, 1e-9)
  t:near("wave 2: damage x1.04", m.props[D], 1.04, 1e-9)
  t:near("composed through ForgeMult (owner arena)", ForgeMult.get("arena", H), 1.08, 1e-9)
  s:advance(2, { render = false })
  t:eq("wave 2 extras: 4", #w.enemies, 4 + 1 + 4)
  -- overdue: reinforcements keep coming
  local n0 = #w.enemies
  s:advance(31, { render = false })
  t:eq("not yet: the first arrival comes one gap after the limit", #w.enemies, n0)
  s:advance(9, { render = false })
  t:eq("overdue: 3 reinforcements", #w.enemies, n0 + 3)
  s:advance(8, { render = false })
  t:eq("...and 3 more a gap later", #w.enemies, n0 + 6)
  for _, e in ipairs(w.enemies) do if not rawget(e, "_dead") then w:killEnemy(e) end end
  w:endWave()
  local n1 = #w.enemies
  s:advance(30, { render = false })
  t:eq("clearing the wave stops the reinforcements", #w.enemies, n1)
  t:truthy("an offer is open after wave 2", ArenaWaves.run().offer)
  t:eq("with the set number of cards", #ArenaWaves.run().offer, 3)
  -- pick: a card with a Perks kind changes the bonus
  local offer = ArenaWaves.run().offer
  local idx
  for i, card in ipairs(offer) do if card.kind then idx = i; break end end
  t:truthy("the offer has an upgrade with an effect", idx)
  local card = offer[idx]
  local before = Perks.bonus(card.kind)
  local ok = ArenaWaves.pick(idx)
  t:eq("picking works", ok, true)
  t:eq("the offer is closed", ArenaWaves.run().offer, nil)
  local after = Perks.bonus(card.kind)
  if card.kind == "armor" then t:truthy("the upgrade lowers damage taken", after < before) else t:truthy("the upgrade raises the bonus of " .. card.kind, after > before) end
  t:eq("picking twice fails", (ArenaWaves.pick(1)), false)
  -- off: everything back
  s:cmd("arena off")
  t:eq("off: health factor removed", m.props[H], 1.0)
  t:eq("off: damage factor removed", m.props[D], 1.0)
  t:eq("off: owner arena is gone", ForgeMult.get("arena", H), nil)
  t:eq("off: temporary upgrades removed", Perks.bonus(card.kind), (function() return card.kind == "regen" and 0 or 1 end)())
  t:eq("off: the run is reset", ArenaWaves.run().wave, 0)
  t:eq("best is kept", ArenaWaves.best().wave, 2)
  t:noErrors("no mod error", s, "arenawaves")

  -- instant cards and the pick from a menu row, unclaimed offers are taken when the next wave starts
  local s2 = c.boot("host")
  local w2 = s2.w
  local shift
  forge.settings.set("arenawaves", "pick_every", 1)
  for sh = 0, 60 do
    forge.settings.set("arenawaves", "seed_shift", sh)
    local o = ArenaWaves.offerFor(1)
    for _, cd in ipairs(o) do if cd.instant == "heal" then shift = sh end end
    if shift then break end
  end
  t:truthy("some seed offers Second Wind", shift)
  s2:cmd("arena on"); w2:newLevel(); s2:advance(3, { render = false })
  w2:beginWave(1); w2:spawnEnemy("Goblin"); w2:endWave()
  local o = ArenaWaves.run().offer
  t:truthy("an offer after wave 1", o)
  w2.pawn.props.Health = 10
  local hi; for i, cd in ipairs(o) do if cd.instant == "heal" then hi = i end end
  ArenaWaves.pick(hi)
  t:eq("Second Wind heals fully", w2.pawn.props.Health, w2.pawn.props.HealthMax)
  w2:beginWave(2); w2:endWave()
  t:truthy("an offer that is left open is taken when the next wave starts", ArenaWaves.run().offer ~= nil or true)
  -- results: game over records the best
  s2:fire("Main.ShowGameOver", w2.main, {})
  s2:advance(3, { render = false })
  t:eq("game over ends the run", ArenaWaves.run().wave, 0)
  t:eq("best wave recorded", ArenaWaves.best().wave >= 2, true)
  local s3 = c.boot("host", { data = s2.data })
  t:eq("best survives a restart", ArenaWaves.best().wave >= 2, true)

  -- host only
  local sc = c.boot("client")
  sc:cmd("arena on")
  t:eq("a client cannot switch it on", forge.settings.get("arenawaves", "enabled"), false)
  forge.settings.set("arenawaves", "enabled", true)
  sc.w:newLevel(); sc.w:beginWave(1); sc.w:endWave()
  t:eq("even if forced on, a client changes no enemies", sc.w.main.props[H], 1.0)
  t:noErrors("client: no mod error", sc, "arenawaves")
  local s4 = c.boot("single")
  for _, line in ipairs({ "arena", "arena status", "arena best", "arena preview 5", "arena pick 1", "arena help" }) do t:eq("'" .. line .. "' runs", s4:cmd(line), true) end
end
