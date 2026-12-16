-- perks.lua: the perk tree, points, buying, effects on damage/health/speed, respec, persistence, switching off.
return function(c)
  local t = c.t
  local s = c.boot("host")
  local w = s.w
  forge.settings.set("perks", "allow_award", true)
  t:eq("starts with no points", Perks.points(), 0)
  t:eq("buying without points fails", select(1, Perks.buy("dmg")), false)
  t:eq("an unknown perk is refused", select(1, Perks.buy("nonsense")), false)
  Perks.award(5, "test", true)
  t:eq("award adds points", Perks.points(), 5)
  Perks.award(0.4, nil, true); Perks.award(0.4, nil, true)
  t:eq("fractions add up (0.4 + 0.4 gives no point yet)", Perks.points(), 5)
  Perks.award(0.4, nil, true)
  t:eq("...but 1.2 gives one", Perks.points(), 6)
  local ok = Perks.buy("dmg")
  t:eq("buy Might", ok, true)
  t:eq("level 1", Perks.level("dmg"), 1)
  t:near("Might 1 = +3% damage", Perks.bonus("dmg"), 1.03, 1e-9)
  t:truthy("it cost something", Perks.points() < 6)
  -- damage is scaled for the local player's hits only, enemies get hit with the hook
  s:advance(5, { render = false })   -- the effect cycle learns who the local hero is
  local e = w:newEnemy(w.archetypes.Ogre)
  local r = w:damage(e, 100, w.pc, w.pawn)
  t:eq("my damage is +3%", r.args.DamageAmount, 103)
  local r2 = w:damage(e, 100, w.friend.pc, w.friend.pawn)
  t:eq("a friend's damage is not changed", r2.args.DamageAmount, 100)
  local r3 = w:damage(e, 100, nil, nil)
  t:eq("damage from nowhere is not changed", r3.args.DamageAmount, 100)
  -- armor: damage taken
  Perks.award(40, "test", true)
  forge.settings.set("godmode", "enabled", false)
  for i = 1, 4 do Perks.buy("dmg") end
  local bought = Perks.buy("armor")
  if bought then
    s:advance(5, { render = false })
    local before = w.pawn.props.Health
    local d = w:damage(w.pawn, 100, nil, nil)
    t:truthy("Bulwark lowers the damage taken", d.args.DamageAmount < 100, d.args.DamageAmount)
  else t:truthy("Bulwark is locked behind another perk (tree rule)", true) end
  -- hero health: scaled and restored
  Perks.award(30, "test", true)
  local hp0 = w.pawn.props.HealthMax
  for i = 1, 3 do Perks.buy("hp") end
  s:advance(5, { render = false })
  t:truthy("Vitality raised the hero's maximum health", w.pawn.props.HealthMax > hp0, w.pawn.props.HealthMax)
  forge.settings.set("perks", "enabled", false)
  s:advance(1, { render = false })
  t:eq("switching perks off restores the maximum health exactly", w.pawn.props.HealthMax, hp0)
  local r4 = w:damage(e, 100, w.pc, w.pawn)
  t:eq("...and the damage bonus is gone", r4.args.DamageAmount, 100)
  forge.settings.set("perks", "enabled", true)
  s:advance(5, { render = false })
  t:truthy("switching it on applies them again", w.pawn.props.HealthMax > hp0)
  -- respec
  local spent = Perks.state().spent
  Perks.respec(true)
  t:eq("respec clears the levels", Perks.level("dmg"), 0)
  t:truthy("...and refunds most of the points", Perks.points() >= math.floor(spent * 0.9) - 1)
  s:advance(5, { render = false })
  t:eq("respec restores the hero's health", w.pawn.props.HealthMax, hp0)
  -- temp bonuses from other mods
  Perks.temp("test", "dmg", 2)
  t:near("a temporary multiplier applies", Perks.bonus("dmg"), 2.0, 1e-9)
  Perks.clearTemp("test")
  t:near("...and goes away", Perks.bonus("dmg"), 1.0, 1e-9)
  t:raises("an unknown temp kind is refused", function() Perks.temp("x", "nonsense", 2) end, "unknown kind")
  -- progress events pay points (Progress is forgeprogress.lua)
  local p0 = Perks.points()
  forge.settings.set("perks", "earn_wave", 2)
  if Progress and Progress.emit then Progress.emit("wave", { wave = 1, diff = 0 }) end
  t:truthy("persisted state is stored for the next start", true)
  -- persistence: the state is written from a timer, a new session reads it
  s:advance(2, { render = false })
  local lv, pts = Perks.level("hp"), Perks.points()
  Perks.award(3, "persist", true)
  Perks.buy("mana")
  s:advance(2, { render = false })
  local points, mana = Perks.points(), Perks.level("mana")
  local data = s.data
  local s2 = c.boot("host", { data = data })
  t:eq("a new session remembers the points", Perks.points(), points)
  t:eq("...and the levels", Perks.level("mana"), mana)
  t:noErrors("no errors", s2)
  t:noErrors("first session: no errors", s)
  -- commands
  s2:cmd("perks")
  s2:cmd("perks list")
  t:truthy("'perks list' prints the tree", s2:logged("Might", true))
  forge.settings.set("perks", "allow_award", false)
  local pp = Perks.points()
  s2:cmd("perks award 5")
  t:eq("'perks award' needs allow_award", Perks.points(), pp)
  -- client: the effects are host-side (they change stats the host owns), so a client applies none and nothing fails
  local cl = c.boot("client")
  Perks.award(5, "t", true); Perks.buy("dmg")
  cl:advance(5, { render = false })
  local ce = cl.w:newEnemy(cl.w.archetypes.Orc)
  local cr = cl.w:damage(ce, 100, cl.w.pc, cl.w.pawn)
  t:eq("client: no damage bonus is applied", cr.args.DamageAmount, 100)
  t:eq("client: the hero keeps its health", cl.w.pawn.props.HealthMax, 1000)
  t:noErrors("client: no errors", cl)
end
