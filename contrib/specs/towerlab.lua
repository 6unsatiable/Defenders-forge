-- towerlab.lua (staged): damage credited to defenses only, rolling dps, efficiency per unit, overlay, benchmark and records, dummies (placed, healed, removed), host rule.
return function(c)
  local t = c.t
  local s = c.boot("host")
  local w = s.w
  s:defineFunc("DunDefPlayer", "Spawn", function(self, cls, a, b, at, rot, arch) return w:newEnemy(arch, at) end)
  s:defineFunc("DunDefEnemy", "Destroy", function(self) self:destroy() end)
  w:newLevel()
  local ogre = w:spawnEnemy("Ogre")
  local tA = w:newTower({ Health = 500, UpgradeLevel = 1, Location = { x = 200, y = 0, z = 0 }, TowerUnitCost = 4 })
  local tB = w:newTower({ Health = 500, UpgradeLevel = 3, Location = { x = 300, y = 0, z = 0 }, TowerUnitCost = 2 })
  -- hits: a tower hit counts, a hero hit and a hit from nowhere do not
  w:damage(ogre, 100, w.pc, w.pawn)
  w:damage(ogre, 100, nil, nil)
  t:eq("hero hits and unknown hits are not defense damage", next(TowerLab.towers()), nil)
  for i = 1, 10 do
    w:damage(ogre, 500, w.pc, tA)
    w:damage(ogre, 500, w.pc, tB)
    w:damage(ogre, 250, w.pc, tB)
    s:advance(1, { render = false })
    ogre.props.Health = ogre.props.HealthMax
  end
  local snap, total = TowerLab.snapshot()
  t:eq("two defenses recorded", #snap, 2)
  t:near("total damage", total, 10 * 1250)
  t:eq("the stronger defense is first", snap[1].units, 2)
  t:truthy("its dps is above the other's", snap[1].dps > snap[2].dps)
  t:near("dps is about the damage per second (750/s for B)", snap[1].dps, 750, 120)
  t:near("efficiency is dps per unit (B: 2 units)", snap[1].eff, snap[1].dps / 2, 1e-9)
  t:near("efficiency (A: 4 units)", snap[2].eff, snap[2].dps / 4, 1e-9)
  t:eq("the upgrade level is read", snap[1].lvl, 3)
  t:near("shares add up to 1", snap[1].share + snap[2].share, 1, 1e-9)
  t:near("B did 60% of the defense damage", snap[1].share, 0.6, 1e-9)
  -- rolling window: the dps fades when the defenses stop
  s:advance(25, { render = false })
  t:eq("after the window nothing is current", TowerLab.snapshot()[1].dps, 0)
  t:near("...but the total stays", TowerLab.snapshot()[1].total, 7500, 1e-9)
  t:noErrors("no mod error", s, "towerlab")

  -- overlay
  forge.settings.set("towerlab", "overlay", true)
  w:damage(ogre, 500, w.pc, tA); s:advance(1, { render = false }); s:frame(1 / 30, true)
  local text = {}
  for _, d in ipairs(w.canvas.draws) do if d.fn == "DrawTextShadowed" then text[#text + 1] = tostring(d.args[1]) end end
  t:contains("the overlay draws its title", table.concat(text, "|"), "Tower lab")
  forge.settings.set("towerlab", "overlay", false)

  -- benchmark and records
  s:cmd("lab bench 10")
  for i = 1, 10 do w:damage(ogre, 400, w.pc, tA); ogre.props.Health = ogre.props.HealthMax; s:advance(1, { render = false }) end
  s:advance(2, { render = false })
  t:truthy("the benchmark finished", TowerLab.lastBench and #TowerLab.lastBench == 1)
  t:near("benchmark dps = damage / seconds", TowerLab.lastBench[1].dps, 400, 1e-9)
  t:near("benchmark efficiency per unit", TowerLab.lastBench[1].eff, 100, 1e-9)
  local rec = TowerLab.records()["Tower-L1"]
  t:truthy("a record was kept", rec)
  t:near("record dps", rec.dps, 400, 0.1)
  s:cmd("lab bench 5")
  for i = 1, 5 do w:damage(ogre, 100, w.pc, tA); ogre.props.Health = ogre.props.HealthMax; s:advance(1, { render = false }) end
  s:advance(2, { render = false })
  t:near("a worse run does not replace the record", TowerLab.records()["Tower-L1"].dps, 400, 0.1)
  s:advance(3, { render = false })
  local s2 = c.boot("host", { data = s.data })
  t:truthy("records survive a restart", TowerLab.records()["Tower-L1"])

  -- reset
  s:cmd("lab reset")
  t:eq("reset clears the measurements", next(TowerLab.towers()), nil)

  -- dummies
  local s3 = c.boot("host")
  local w3 = s3.w
  s3:defineFunc("DunDefPlayer", "Spawn", function(self, cls, a, b, at, rot, arch) return w3:newEnemy(arch, at) end)
  s3:defineFunc("DunDefEnemy", "Destroy", function(self) self:destroy() end)
  w3:newLevel()
  local tw = w3:newTower()
  s3:cmd("lab dummy 2 Orc")
  t:eq("two dummies", TowerLab.dummies(), 2)
  local d1
  for _, e in ipairs(w3.enemies) do if TowerLab.isDummy(e) then d1 = e end end
  t:truthy("a dummy is marked", d1)
  t:eq("a dummy has the set health", d1.props.HealthMax, 1000000)
  t:eq("...and does not move", d1.props.GroundSpeed, 0)
  w3:damage(d1, 600000, w3.pc, tw)
  s3:advance(1, { render = false })
  t:eq("a dummy is healed back", d1.props.Health, 1000000)
  w3:damage(d1, 600000, w3.pc, tw); w3:damage(d1, 600000, w3.pc, tw)
  s3:advance(1, { render = false })
  t:eq("...and never dies", rawget(d1, "_dead"), nil)
  s3:cmd("lab dummy 9")
  t:eq("the limit holds (6)", TowerLab.dummies(), 6)
  s3:cmd("lab dummy clear")
  t:eq("clear removes them", TowerLab.dummies(), 0)
  t:eq("...really", rawget(d1, "_dead"), true)
  s3:cmd("lab dummy 1 Dragon")
  t:eq("an unknown kind is refused", TowerLab.dummies(), 0)
  t:noErrors("dummies: no mod error", s3, "towerlab")
  -- a client cannot place dummies
  local sc = c.boot("client")
  sc.w:newLevel(); sc:cmd("lab dummy 2")
  t:eq("client: no dummies", TowerLab.dummies(), 0)
  -- off: nothing recorded
  local s4 = c.boot("single")
  forge.settings.set("towerlab", "enabled", false)
  s4.w:newLevel(); local o4 = s4.w:spawnEnemy("Ogre"); s4.w:damage(o4, 100, s4.w.pc, s4.w:newTower())
  t:eq("off: nothing recorded", next(TowerLab.towers()), nil)
  for _, line in ipairs({ "lab", "lab top", "lab records", "lab overlay", "lab help", "lab bench", "lab reset" }) do t:eq("'" .. line .. "' runs", s4:cmd(line), true) end
  t:noErrors("single: no mod error", s4, "towerlab")
end
