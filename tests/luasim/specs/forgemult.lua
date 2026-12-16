-- forgemult.lua: factors of several mods multiply; the original comes back exactly; chaos, bossevents, runmods and waves compose.
return function(c)
  local t = c.t
  local s = c.boot("host")
  local m = s.w.main
  local P = "GlobalEnemyHealthMultiplier"
  m.props[P] = 1.5   -- the game's own value is not 1
  ForgeMult.set("a", P, 2)
  t:near("one factor multiplies the original", m.props[P], 3.0)
  ForgeMult.set("b", P, 3)
  t:near("two factors multiply (1.5 x 2 x 3)", m.props[P], 9.0)
  ForgeMult.set("a", P, 4)
  t:near("a mod's new factor replaces its own old one", m.props[P], 18.0)
  t:near("effective() reads Main", ForgeMult.effective(P), 18.0)
  t:eq("get() returns a mod's factor", ForgeMult.get("a", P), 4)
  t:eq("list() is sorted and complete", #ForgeMult.list(), 2)
  t:eq("list() entry", ForgeMult.list()[1].owner, "a")
  ForgeMult.clear("a")
  t:near("clearing one mod leaves the other's factor", m.props[P], 4.5)
  ForgeMult.clear("b")
  t:eq("the original value comes back EXACTLY", m.props[P], 1.5)
  -- clear of an unknown owner is harmless
  ForgeMult.clear("nobody")
  t:eq("clear of an unknown owner does nothing", m.props[P], 1.5)
  -- a second property is independent
  ForgeMult.set("a", "GlobalEnemyDamageMultiplier", 2)
  ForgeMult.set("a", P, 2)
  ForgeMult.clear("a", P)
  t:eq("clear(owner, prop) clears one property", m.props[P], 1.5)
  t:near("...and keeps the other", m.props.GlobalEnemyDamageMultiplier, 2.0)
  ForgeMult.clear("a")
  -- bad factors are refused
  for _, bad in ipairs({ 0, -1, 1001, "x", 0 / 0 }) do
    t:raises("factor " .. tostring(bad) .. " is refused", function() ForgeMult.set("a", P, bad) end, "factor must be a number above 0")
  end
  t:eq("a refused factor changed nothing", m.props[P], 1.5)
  -- a new level forgets everything and does not write into the new Main
  ForgeMult.set("a", P, 5)
  s.w:newLevel()
  t:eq("new level: Main has the game's fresh value", m.props[P], 1.0)
  t:eq("new level: no factors are left", #ForgeMult.list(), 0)
  ForgeMult.set("a", P, 2)
  t:near("after a new level a factor applies to the new value", m.props[P], 2.0)
  ForgeMult.clear("a")
  t:eq("...and goes back to the new level's value", m.props[P], 1.0)
  t:noErrors("no errors", s)

  -- composition of the real mods: chaos (Iron Horde x2) x runmods (tank x1.75) x waves-style factor
  local s2 = c.boot("host")
  local m2 = s2.w.main
  s2:cmd("chaos 4")
  t:near("chaos Iron Horde doubles enemy health", m2.props[P], 2.0)
  forge.settings.set("runmods", "enabled", true)
  RunMods.add("tank")
  t:near("chaos x run modifier multiply (2 x 1.75)", m2.props[P], 3.5)
  ChaosMods.clear()
  t:near("clearing chaos leaves the run modifier", m2.props[P], 1.75)
  RunMods.remove("tank")
  t:eq("removing the last factor restores the original", m2.props[P], 1.0)
  t:noErrors("composition: no errors", s2)
  -- the order does not matter
  local s3 = c.boot("host")
  forge.settings.set("runmods", "enabled", true)
  RunMods.add("tank"); RunMods.add("fragile")
  t:near("tank x fragile", s3.w.main.props[P], 1.75 * 0.6)
  s3:cmd("chaos 5")   -- Pushovers x0.5
  t:near("...and chaos Pushovers", s3.w.main.props[P], 1.75 * 0.6 * 0.5, 1e-9)
  forge.settings.set("runmods", "enabled", false)
  t:near("switching run modifiers off leaves chaos", s3.w.main.props[P], 0.5, 1e-9)
  s3:cmd("chaos off")
  t:eq("everything off: exactly 1", s3.w.main.props[P], 1.0)
end
