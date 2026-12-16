-- newgameplus.lua (staged): factors through ForgeMult (composition, restore), offer after victory, accept, cap, rewards, client refusal, persistence.
return function(c)
  local t = c.t
  local P_H, P_D = "GlobalEnemyHealthMultiplier", "GlobalEnemyDamageMultiplier"
  local s = c.boot("host")
  local w, m = s.w, s.w.main
  t:eq("starts at level 0", NewGamePlus.level(), 0)
  t:near("level 0 changes nothing", m.props[P_H], 1.0)
  local f3 = NewGamePlus.factors(3)
  t:near("factors: health 1 + 3 x 0.25", f3.hp, 1.75)
  t:near("factors: damage 1 + 3 x 0.10", f3.dmg, 1.3)
  s:cmd("ng set 3")
  t:eq("ng set 3", NewGamePlus.level(), 3)
  t:near("enemy health x1.75 through ForgeMult", m.props[P_H], 1.75)
  t:near("enemy damage x1.3", m.props[P_D], 1.3)
  t:near("owner ngplus is listed", ForgeMult.get("ngplus", P_H), 1.75)
  -- composes with chaos and comes back exactly
  s:cmd("chaos 4")     -- Iron Horde: health x2
  t:near("composed with chaos (1.75 x 2)", m.props[P_H], 3.5)
  s:cmd("chaos off")
  t:near("chaos off leaves NG+", m.props[P_H], 1.75)
  -- a new level resets the game's values and NG+ puts them back (the level event comes after 2 s, the first wave also does it)
  w:newLevel()
  t:near("a new level starts from the game's value", m.props[P_H], 1.0)
  s:advance(3, { render = false })
  t:near("...and NG+ is applied again", m.props[P_H], 1.75)
  -- off: exact restore
  s:cmd("ng off")
  t:eq("ng off sets level 0", NewGamePlus.level(), 0)
  t:eq("health back to exactly 1", m.props[P_H], 1.0)
  t:eq("damage back to exactly 1", m.props[P_D], 1.0)
  -- switching the mod off clears the factors too
  s:cmd("ng set 2"); t:near("level 2", m.props[P_H], 1.5)
  forge.settings.set("newgameplus", "enabled", false)
  t:eq("disabling restores health", m.props[P_H], 1.0)
  t:eq("...and damage", m.props[P_D], 1.0)
  t:eq("the level is kept while switched off", NewGamePlus.level(), 2)
  forge.settings.set("newgameplus", "enabled", true)
  t:near("switching on applies again", m.props[P_H], 1.5)
  -- cap
  s:cmd("ng set 99")
  t:eq("the level is capped", NewGamePlus.level(), 10)
  forge.settings.set("newgameplus", "cap", 4)
  t:eq("lowering the cap lowers the level", NewGamePlus.level(), 4)
  forge.settings.set("newgameplus", "cap", 10)

  -- offer after victory and rewards
  s:cmd("ng set 2")
  w:newLevel(); s:advance(3, { render = false })
  local pts = Perks.points() + (Perks.state().frac or 0)
  w:beginWave(); s:advance(1, { render = false }); w:endWave()
  local afterWave = Perks.points() + (Perks.state().frac or 0)
  t:truthy("a cleared wave pays NG+ bonus points (and the perks mod its own)", afterWave > pts)
  local bonus0 = NewGamePlus.state().paid
  t:near("the bonus is 0.2 x 2 x 0.5 per wave", bonus0, 0.2, 1e-9)
  s:fire("DunDefGameReplicationInfo.DoLevelVictory", w.gri, {})
  s:advance(1, { render = false })
  t:eq("victory counts a clear", NewGamePlus.state().clears, 1)
  t:eq("...and the best level", NewGamePlus.state().best, 2)
  t:eq("the next level is on offer", NewGamePlus.offer(), 3)
  s:cmd("ng accept")
  t:eq("accepting takes the offered level", NewGamePlus.level(), 3)
  t:eq("the offer is gone", NewGamePlus.offer(), nil)
  t:near("health x1.75", m.props[P_H], 1.75)
  s:cmd("ng accept")
  t:eq("accepting twice does nothing", NewGamePlus.level(), 3)
  t:noErrors("no mod error", s, "newgameplus")

  -- a victory at level 0 also makes an offer, declining clears it
  s:cmd("ng off")
  local s2 = c.boot("host")
  s2.w:newLevel(); s2.w:beginWave(); s2:advance(1, { render = false }); s2.w:endWave()
  s2:fire("DunDefGameReplicationInfo.DoLevelVictory", s2.w.gri, {})
  t:eq("victory offers level 1", NewGamePlus.offer(), 1)
  s2:cmd("ng decline")
  t:eq("declined", NewGamePlus.offer(), nil)
  t:eq("no clear counted at level 0", NewGamePlus.state().clears, 0)

  -- persistence
  s2:cmd("ng set 5"); s2:advance(3, { render = false })
  local s3 = c.boot("host", { data = s2.data })
  t:eq("the level survives a restart", NewGamePlus.level(), 5)

  -- a client never changes enemies and is not paid
  local sc = c.boot("client")
  local before = sc.w.main.props[P_H]
  sc:cmd("ng set 4")
  t:eq("client: the command is refused", NewGamePlus.level(), 0)
  t:eq("client: enemies untouched", sc.w.main.props[P_H], before)
  t:noErrors("client: no mod error", sc, "newgameplus")
  -- commands answer
  local s4 = c.boot("single")
  for _, line in ipairs({ "ng", "ng status", "ng rules", "ng help", "ng up", "ng down" }) do t:eq("'" .. line .. "' runs", s4:cmd(line), true) end
  t:noErrors("single: no mod error", s4, "newgameplus")
end
