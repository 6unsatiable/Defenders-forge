-- bossevents.lua: special waves (Boss Rush, Elite wave, Double boss, Mini boss), host only, cleaned up when the wave ends.
return function(c)
  local t = c.t
  local HP, DMG = "GlobalEnemyHealthMultiplier", "GlobalEnemyDamageMultiplier"
  local function setup(mode)
    local s = c.boot(mode)
    forge.settings.set("bossevents", "enabled", mode ~= "client" and true or false)
    return s
  end
  -- Elite wave: every enemy elite with chance 1
  local s = setup("host")
  local w = s.w
  forge.settings.set("bossevents", "event", "Elite wave")
  forge.settings.set("bossevents", "elite_chance", 1)
  w:beginWave()
  t:eq("the wave start chose the event", BossEvents.current() and BossEvents.current().name, "Elite wave")
  local e = w:spawnEnemy("Orc")
  s:advance(0.5, { render = false })
  t:eq("an elite has double health (400 x 2)", e.props.HealthMax, 800)
  t:near("an elite is bigger (x1.3)", e.props.DrawScale, 1.3, 1e-9)
  t:eq("an elite looks golden", e.props.Golded, true)
  t:eq("the count is kept", BossEvents.counts().elites, 1)
  w:endWave()
  t:eq("the wave end clears the event", BossEvents.current(), nil)

  -- Boss Rush: ground enemies become ogres, damage factor through ForgeMult, flyers left alone
  forge.settings.set("bossevents", "event", "Boss Rush")
  w.gri.props.WaveNumber = 2
  w:beginWave()
  t:eq("Boss Rush started", BossEvents.current().name, "Boss Rush")
  t:near("Boss Rush: enemy damage x1.25", w.main.props[DMG], 1.25)
  local g = w:spawnEnemy("Goblin")
  t:eq("Boss Rush: a goblin becomes an ogre", g._class, "DunDefOgre")
  local wy = w:spawnEnemy("Wyvern")
  t:eq("Boss Rush: a wyvern stays a wyvern", wy._class, "DunDefWyvern")
  s:advance(0.5, { render = false })
  t:eq("Boss Rush: ogre health x1.5 (2000)", g.props.HealthMax, 3000)
  -- composes with chaos (health) instead of overwriting it
  s:cmd("chaos 4")
  t:near("chaos health factor stands next to the boss damage factor", w.main.props[HP], 2.0)
  t:near("...and the damage factor is still there", w.main.props[DMG], 1.25)
  ChaosMods.clear()
  w:endWave()
  t:eq("the wave end restores damage exactly", w.main.props[DMG], 1.0)

  -- every N-th wave
  forge.settings.set("bossevents", "event", "Mini boss")
  forge.settings.set("bossevents", "every", 5)
  w.gri.props.WaveNumber = 3
  w:beginWave(); t:eq("every=5: wave 3 has no event", BossEvents.current(), nil); w:endWave()
  w.gri.props.WaveNumber = 5
  w:beginWave(); t:eq("every=5: wave 5 has one", BossEvents.current() and BossEvents.current().name, "Mini boss")
  -- the mini boss comes in with the next spawned enemy
  w:spawnEnemy("Goblin")
  s:advance(1, { render = false })
  t:eq("a mini boss joined", BossEvents.counts().bosses, 1)
  local ogres = 0
  for _, x in ipairs(forge.all("DunDefOgre")) do ogres = ogres + 1 end
  t:truthy("...as an ogre", ogres >= 1)
  w:endWave()
  forge.settings.set("bossevents", "every", 0)

  -- final wave: double boss
  forge.settings.set("bossevents", "final_boss", true)
  forge.settings.set("bossevents", "event", "Elite wave")
  w.gri.props.WaveNumber = 25; w.gri.props.FinalWaveNumber = 25
  w:beginWave()
  t:eq("final wave: Double boss overrides the event", BossEvents.current() and BossEvents.current().name, "Double boss")
  w:spawnEnemy("Goblin"); w:spawnEnemy("Goblin")   -- one boss joins per spawned enemy
  s:advance(1, { render = false })
  t:eq("two bosses spawned", BossEvents.counts().bosses, 2)
  w:endWave()
  forge.settings.set("bossevents", "final_boss", false)

  -- commands
  s:cmd("boss now rush")
  t:eq("'boss now rush' starts one by hand", BossEvents.current() and BossEvents.current().name, "Boss Rush")
  s:cmd("boss clear")
  t:eq("'boss clear' ends it", BossEvents.current(), nil)
  t:eq("...and restores damage", w.main.props[DMG], 1.0)
  s:cmd("boss now rush")
  s:cmd("boss off")
  t:eq("'boss off' clears an active event", BossEvents.current(), nil)
  t:eq("...and the setting is off", BossEvents.isOn(), false)
  s:cmd("boss every 4")
  t:eq("'boss every 4'", forge.settings.get("bossevents", "every"), 4)
  s:cmd("boss every 99")
  t:eq("'boss every 99' is clamped to the setting's maximum", forge.settings.get("bossevents", "every"), 20)
  s:cmd("boss event double")
  t:eq("'boss event double'", forge.settings.get("bossevents", "event"), "Double boss")
  -- a new level drops the state
  forge.settings.set("bossevents", "every", 0); forge.settings.set("bossevents", "enabled", true)
  w:beginWave()
  w:newLevel()
  t:eq("a new level drops the event", BossEvents.current(), nil)
  t:truthy("forge menu page", ForgeMenu.pages["Boss events"])
  t:noErrors("host: no errors", s)

  -- client: nothing happens
  local cl = setup("client")
  forge.settings.set("bossevents", "enabled", true)   -- a client with the setting on must still do nothing
  cl.w:beginWave()
  t:eq("client: no event at the wave start", BossEvents.current(), nil)
  cl:cmd("boss now rush")
  t:eq("client: 'boss now' is refused", BossEvents.current(), nil)
  cl:cmd("boss on")
  t:truthy("client: the refusal is logged", cl:logged("only works when you are the host", true))
  t:eq("client: damage untouched", cl.w.main.props[DMG], 1.0)
  t:noErrors("client: no errors", cl)
end
