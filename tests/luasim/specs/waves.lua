-- waves.lua: plays the wave scripts of ForgeMods\waves (checking, loading, multipliers through ForgeMult, spawner tables, per-enemy levers).
return function(c)
  local t = c.t
  local HP, DMG = "GlobalEnemyHealthMultiplier", "GlobalEnemyDamageMultiplier"
  local SCRIPT = [[{"format":"forge-waves","version":1,"name":"t1","title":"Test script","waves":[
    {"label":"Warmup","mult":{"health":2,"damage":1.5},"groups":[{"enemy":"Goblin","count":4,"delay":0,"interval":1,"health":1.5,"scale":1.5}]},
    {"label":"Boss","bossWave":true,"groups":[{"enemy":"Ogre","count":1,"boss":true,"health":3},{"enemy":"Wyvern","count":2}]}]}]]
  local function put(s, name, text) s.files.waves[name] = { text = text, time = os.time(), seq = 1 } end
  local s = c.boot("host")
  local w = s.w
  put(s, "t1", SCRIPT)
  put(s, "badformat", [[{"format":"nope","version":1,"waves":[{"groups":[]}]}]])
  put(s, "nowaves", [[{"format":"forge-waves","version":1,"waves":[]}]])
  put(s, "junkgroup", [[{"format":"forge-waves","version":1,"waves":[{"groups":[{"enemy":"Dragon","count":3},{"enemy":"Goblin","count":2}]}]}]])
  put(s, "broken", "{ this is not json")
  t:truthy("the listing shows the files", #WaveScripts.list() >= 3)
  local sc, problems = WaveScripts.check("t1")
  t:truthy("a good script checks", sc ~= nil and #sc.waves == 2 and #problems == 0)
  t:eq("title is read", sc.title, "Test script")
  t:eq("group fields are kept", sc.waves[1].groups[1].count, 4)
  t:eq("the boss flag is kept", sc.waves[2].bossWave, true)
  local bad, why = WaveScripts.check("badformat")
  t:truthy("a wrong format is refused", bad == nil and why[1]:find("forge%-waves") ~= nil, why and why[1])
  t:truthy("a script without waves is refused", WaveScripts.check("nowaves") == nil)
  local jg, jp = WaveScripts.check("junkgroup")
  t:truthy("an unknown enemy only drops that group", jg ~= nil and #jg.waves[1].groups == 1 and #jp == 1 and jp[1]:find("unknown enemy") ~= nil, jp and jp[1])
  t:truthy("broken JSON is reported", WaveScripts.check("broken") == nil)
  t:truthy("a missing file is reported", WaveScripts.check("missing") == nil)
  t:truthy("bad names are refused", WaveScripts.check("../etc") == nil and WaveScripts.check("UPPER") == nil)

  -- loading sets the final wave to the script's length
  t:eq("load", (WaveScripts.load("t1")), true)
  t:eq("status: name", WaveScripts.status().name, "t1")
  t:eq("status: waves", WaveScripts.status().waves, 2)
  t:eq("the final wave follows the script", w.gri.props.FinalWaveNumber, 2)
  -- the game sets the final wave again: the hook keeps the script's value
  local r = s:fire("Main.SetFinalWaveNumber", w.main, { theFinalWaveNumber = 40 }, function(_, a) w.gri.props.FinalWaveNumber = a.theFinalWaveNumber end)
  t:eq("Main.SetFinalWaveNumber is overridden by the script length", w.gri.props.FinalWaveNumber, 2)

  -- the spawner tables are rewritten: three lanes with entries of the game's own wave
  local function lane(n, count)
    local entries = {}
    for i = 1, 3 do entries[i] = { EnemyTemplate = w.archetypes.Orc, NumberOfEnemies = (i == 1) and count or 0, MinimumMasterWaveForThisGroup = 0, MaximumMasterWaveForThisGroup = 0,
      TimeOfWave = 5, SpawnInterval = 2, RandomSpawnInterval = 1, WaveModulusForInclusion = 0, WaveModulusForExclusion = 0, MaximumNumberOfEnemiesForThisGroup = 0 } end
    return s:new_obj("SeqVar_Object", { EnemyWaveEntries = entries }, { path = "Lane" .. n .. ".EnemyWaveEntries_" .. n }), entries
  end
  local l1, e1 = lane(1, 10)
  local l2, e2 = lane(2, 10)
  w.main.props.RegisteredEnemyWaveEntries = {}
  for _, es in ipairs({ e1, e2 }) do for _, e in ipairs(es) do w.main.props.RegisteredEnemyWaveEntries[#w.main.props.RegisteredEnemyWaveEntries + 1] = { NumberOfEnemies = e.NumberOfEnemies } end end
  w.gri.props.WaveNumber = 1
  s:fire("Main.ModifyEnemyWaveEntries", w.main, { entriesVar = l1 })
  s:fire("Main.ModifyEnemyWaveEntries", w.main, { entriesVar = l2 })
  s:advance(0.5, { render = false })
  local total = 0
  for _, es in ipairs({ e1, e2 }) do for _, e in ipairs(es) do if e.EnemyTemplate == w.archetypes.Goblin then total = total + e.NumberOfEnemies end end end
  t:eq("the script's 4 goblins are spread over the lanes (exact)", total, 4)
  local orcs = 0
  for _, es in ipairs({ e1, e2 }) do for _, e in ipairs(es) do if e.EnemyTemplate == w.archetypes.Orc then orcs = orcs + e.NumberOfEnemies end end end
  t:eq("the game's own orcs are gone", orcs, 0)
  t:eq("script timing: spawn interval", e1[1].SpawnInterval, 1.0)
  local reg = 0; for _, r2 in ipairs(w.main.props.RegisteredEnemyWaveEntries) do reg = reg + r2.NumberOfEnemies end
  t:eq("the game's kill target (registered entries) follows", reg, 4)

  -- the wave: multipliers through ForgeMult, cleared at the end
  w:beginWave()
  t:near("wave 1: health x2", w.main.props[HP], 2.0)
  t:near("wave 1: damage x1.5", w.main.props[DMG], 1.5)
  local g = w:spawnEnemy("Goblin")
  t:near("per-enemy size (x1.5)", g.props.DrawScale, 1.5, 1e-9)
  s:advance(0.5, { render = false })
  t:eq("per-enemy health: 100 x 2 (global) x 1.5 (group)", g.props.HealthMax, 300)
  w:endWave()
  t:eq("the wave end clears health", w.main.props[HP], 1.0)
  t:eq("...and damage", w.main.props[DMG], 1.0)
  -- compose with chaos while the wave runs
  w.gri.props.WaveNumber = 1
  w:beginWave()
  s:cmd("chaos 4")
  t:near("chaos x script health", w.main.props[HP], 4.0)
  ChaosMods.clear()
  t:near("chaos cleared, script factor stays", w.main.props[HP], 2.0)
  w:endWave()
  -- global multipliers on top of the script
  forge.settings.set("waves", "health_mult", 3)
  w.gri.props.WaveNumber = 1
  w:beginWave()
  t:near("health_mult 3 x script 2", w.main.props[HP], 6.0)
  w:endWave()
  forge.settings.set("waves", "health_mult", 1)
  -- a wave beyond the script is the game's
  w.gri.props.WaveNumber = 3
  w:beginWave()
  t:eq("wave 3 (beyond the script): nothing is changed", w.main.props[HP], 1.0)
  w:endWave()
  -- off switch
  forge.settings.set("waves", "enabled", false)
  w.gri.props.WaveNumber = 1
  w:beginWave()
  t:eq("enabled=false: a loaded script changes nothing", w.main.props[HP], 1.0)
  w:endWave()
  forge.settings.set("waves", "enabled", true)
  -- stop
  w.gri.props.WaveNumber = 1
  w:beginWave()
  t:near("(script on again)", w.main.props[HP], 2.0)
  t:eq("stop returns the name", WaveScripts.stop(), "t1")
  t:eq("stop clears the multipliers at once", w.main.props[HP], 1.0)
  t:eq("status after stop", WaveScripts.status().name, nil)
  w:endWave()
  -- commands
  s:cmd("waves load t1")
  t:eq("'waves load' loads", WaveScripts.status().name, "t1")
  s:cmd("waves plan t1")
  t:truthy("'waves plan' prints the plan", s:logged("Warmup", true))
  s:cmd("waves stop")
  t:eq("'waves stop'", WaveScripts.status().name, nil)
  t:truthy("forge menu page", ForgeMenu.pages["Wave scripts"] ~= nil)
  t:noErrors("host: no errors", s)

  -- client: a script changes nothing
  local cl = c.boot("client")
  put(cl, "t1", SCRIPT)
  WaveScripts.load("t1")
  cl.w.gri.props.WaveNumber = 1
  cl.w:beginWave()
  t:eq("client: no health factor", cl.w.main.props[HP], 1.0)
  t:eq("client: no damage factor", cl.w.main.props[DMG], 1.0)
  local ce = cl.w:spawnEnemy("Goblin")
  t:eq("client: no per-enemy change", ce.props.DrawScale, 1.0)
  t:noErrors("client: no errors", cl)
end
