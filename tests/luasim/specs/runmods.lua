-- runmods.lua: run modifiers (draft), hardcore, endless, daily; host only; effects composed through ForgeMult and undone cleanly.
return function(c)
  local t = c.t
  local HP, DMG = "GlobalEnemyHealthMultiplier", "GlobalEnemyDamageMultiplier"
  local s = c.boot("host")
  local w = s.w
  forge.settings.set("runmods", "enabled", true)
  t:truthy("switching it on starts a run", RunMods.run() ~= nil)
  -- modifiers
  t:eq("add tank", RunMods.add("tank"), true)
  t:near("Iron Skin: enemy health x1.75", w.main.props[HP], 1.75)
  t:eq("adding it twice is refused", RunMods.add("tank"), false)
  t:eq("an unknown id is refused", RunMods.add("nonsense"), false)
  RunMods.add("glass")
  t:near("Glass Cannon: damage you take x2 (through ForgeMult)", w.main.props[DMG], 2.0)
  t:eq("both are listed", #RunMods.active(), 2)
  t:truthy("ForgeMult shows the owner", (function() for _, e in ipairs(ForgeMult.list()) do if e.owner == "runmods" then return true end end end)())
  RunMods.remove("tank"); RunMods.remove("glass")
  t:eq("removing them restores health", w.main.props[HP], 1.0)
  t:eq("...and damage", w.main.props[DMG], 1.0)
  -- damage you deal (Glass Cannon + Heavy Hitter), only from a player
  RunMods.add("glass"); RunMods.add("heavy")
  local e = w:newEnemy(w.archetypes.Orc)
  local r = w:damage(e, 100, w.pc, w.pawn)
  t:eq("damage dealt by a player: x2 x1.5", r.args.DamageAmount, 300)
  local r2 = w:damage(e, 100, nil, nil)
  t:eq("damage from nowhere is not scaled", r2.args.DamageAmount, 100)
  RunMods.remove("glass"); RunMods.remove("heavy")
  -- vampiric kills heal
  RunMods.add("heal")
  w.pawn.props.Health = 500
  local e2 = w:newEnemy(w.archetypes.Goblin)
  w:killEnemy(e2, w.pc)
  t:truthy("Vampiric Kills healed the hero", w.pawn.props.Health > 500, w.pawn.props.Health)
  RunMods.remove("heal")
  -- draft between waves
  w.gri.props.WaveNumber = 1; w.gri.props.IsInCombatPhase = false
  s:advance(2, { render = false })
  local d = RunMods.draft()
  t:truthy("a draft is offered in the build phase", d ~= nil and #d.options == 3, d and #d.options)
  local first = d.options[1]
  t:eq("pick 1", RunMods.pick(1), true)
  t:truthy("the picked modifier is active", (function() for _, id in ipairs(RunMods.active()) do if id == first then return true end end end)())
  t:eq("no second pick of the same draft", select(1, RunMods.pick(1)), false)
  for _, id in ipairs(RunMods.active()) do RunMods.remove(id) end
  -- a draft nobody picked is autopicked at the wave start
  w.gri.props.WaveNumber = 2
  s:advance(2, { render = false })
  t:truthy("wave 2 draft offered", RunMods.draft() ~= nil)
  w:beginWave()
  t:eq("...and picked for me when the wave starts", #RunMods.active(), 1)
  w:endWave()
  for _, id in ipairs(RunMods.active()) do RunMods.remove(id) end

  -- daily: deterministic
  local a = RunMods.dailySet()
  local b = RunMods.dailySet()
  t:eq("daily set has daily_count entries", #a, 3)
  t:eq("daily set is repeatable (first)", a[1], b[1]); t:eq("(second)", a[2], b[2]); t:eq("(third)", a[3], b[3])
  forge.settings.set("runmods", "daily_shift", 7)
  local c2 = RunMods.dailySet()
  t:truthy("a different shift gives a different challenge", c2[1] ~= a[1] or c2[2] ~= a[2] or c2[3] ~= a[3])
  forge.settings.set("runmods", "daily_shift", 0)
  t:eq("seed does not depend on math.random", RunMods.dailySeed(), RunMods.dailySeed())

  -- hardcore: a hero death fails the run
  forge.settings.set("runmods", "enabled", false)
  t:eq("switching off ends the run state", RunMods.run(), nil)
  forge.settings.set("runmods", "hardcore", true)
  forge.settings.set("runmods", "enabled", true)
  t:eq("hardcore flag in the run", RunMods.run().hardcore, true)
  w.pawn.props.Health = 10
  forge.settings.set("godmode", "enabled", false)
  w:damage(w.pawn, 500, nil)
  t:eq("the death marks the run failed", RunMods.run().failed, true)
  s:advance(3, { render = false })
  t:eq("...and after the delay the run is over", RunMods.run().ended, true)
  t:truthy("...with a summary", RunMods.summary()[1]:find("FAILED") ~= nil, RunMods.summary()[1])
  forge.settings.set("runmods", "hardcore", false)

  -- endless: the final wave moves ahead of the wave, enemies get stronger
  forge.settings.set("runmods", "enabled", false)
  forge.settings.set("runmods", "endless", true)
  w.gri.props.FinalWaveNumber = 5
  w.gri.props.WaveNumber = 5
  forge.settings.set("runmods", "enabled", true)
  w:beginWave()
  t:eq("endless: the final wave is moved past the current wave", w.gri.props.FinalWaveNumber, 6)
  w:endWave()
  w.gri.props.WaveNumber = 7
  w:beginWave()
  local snap = RunMods.snapshot()
  t:truthy("endless: health factor grows after the final wave", snap.hp > 1, snap.hp)
  t:near("endless: health = 1 + 2 waves x 8 %", snap.hp, 1.16, 1e-9)
  t:near("endless: Main health factor", w.main.props[HP], 1.16, 1e-9)
  w:endWave()
  forge.settings.set("runmods", "enabled", false)
  t:eq("switching off restores health", w.main.props[HP], 1.0)
  t:eq("...and damage", w.main.props[DMG], 1.0)
  t:noErrors("host: no errors", s)

  -- a new level drops the run; lowgrav restores gravity
  local s2 = c.boot("host")
  forge.settings.set("runmods", "enabled", true)
  local g0 = s2.w.wi.props.WorldGravityZ
  RunMods.add("lowgrav")
  t:near("Moon Boots: gravity x0.4", s2.w.wi.props.WorldGravityZ, g0 * 0.4, 1e-9)
  forge.settings.set("runmods", "enabled", false)
  t:eq("gravity is restored exactly", s2.w.wi.props.WorldGravityZ, g0)

  -- client: never starts a run, never touches Main
  local cl = c.boot("client")
  forge.settings.set("runmods", "enabled", true)
  t:eq("client: no run", RunMods.run(), nil)
  cl.w:beginWave()
  t:eq("client: still no run after a wave starts", RunMods.run(), nil)
  t:eq("client: Main untouched", cl.w.main.props[HP], 1.0)
  t:noErrors("client: no errors", cl)
end
