-- damagemeter.lua: damage, kills, DPS, per-player rows, scopes, the wave summary and the drawn overlay.
return function(c)
  local t = c.t
  local s = c.boot("host")
  local w = s.w
  local me, friend = "Noah", "Friend"
  local function row(snap, name) for _, p in ipairs(snap.players) do if p.name == name then return p end end end
  w:beginWave()
  local e = w:newEnemy(w.archetypes.Ogre)      -- 2000 health
  w:damage(e, 300, w.pc, w.pawn)
  w:damage(e, 200, w.friend.pc, w.friend.pawn)
  w:damage(e, 100, w.pc, w.pawn)
  local snap = DamageMeter.snapshot("wave")
  t:eq("team total", snap.total, 600)
  t:eq("my damage", row(snap, me) and row(snap, me).dmg, 400)
  t:eq("the friend's damage", row(snap, friend) and row(snap, friend).dmg, 200)
  t:eq("rows are sorted by damage", snap.players[1].name, me)
  t:eq("my biggest hit", row(snap, me).max, 300)
  t:near("my share is two thirds", row(snap, me).share, 66.7, 0.2)
  -- overkill counts only what the enemy had left
  local small = w:newEnemy(w.archetypes.Goblin)   -- 100 health
  w:damage(small, 5000, w.pc, w.pawn)
  snap = DamageMeter.snapshot("wave")
  t:eq("overkill: only the health that was left counts (100, not 5000)", row(snap, me).dmg, 500)
  t:eq("the killing blow is a kill for the damage dealer", row(snap, me).kills, 1)
  -- a kill with no damage seen: nobody's kill
  local ghost = w:newEnemy(w.archetypes.Goblin)
  w:killEnemy(ghost, nil)
  t:truthy("a kill of an enemy nobody hit is nobody's", row(DamageMeter.snapshot("wave"), friend).kills == 0)
  -- defenses
  local tower = w:newTower()
  local e3 = w:newEnemy(w.archetypes.Orc)
  w:damage(e3, 50, nil, tower)
  t:truthy("damage by a defense gets its own row", row(DamageMeter.snapshot("wave"), "Defenses") ~= nil)
  -- enemies hurting each other are not counted
  local e4 = w:newEnemy(w.archetypes.Orc)
  local before = DamageMeter.snapshot("wave").total
  w:damage(e4, 77, nil, e3)
  t:eq("enemy on enemy damage is ignored", DamageMeter.snapshot("wave").total, before)
  -- DPS from the rolling window
  s:advance(1, { render = false })
  w:damage(e, 400, w.pc, w.pawn)
  s:advance(1, { render = false })
  t:truthy("DPS is computed", row(DamageMeter.snapshot("wave"), me).dps > 0, row(DamageMeter.snapshot("wave"), me).dps)
  -- summary at the wave end
  w:endWave()
  local h = DamageMeter.history()
  t:eq("the wave summary is kept", #h, 1)
  t:eq("...with the wave number", h[1].wave, 1)
  t:truthy("...and the player rows", #h[1].players >= 2)
  t:truthy("...and a log line", s:logged("[damagemeter] Wave 1", true))
  -- scopes
  local lvl = DamageMeter.snapshot("level")
  t:truthy("the level scope keeps the numbers after the wave", lvl.total >= 1000, lvl.total)
  w:beginWave()
  t:eq("a new wave resets the wave scope", DamageMeter.snapshot("wave").total, 0)
  t:truthy("...but not the level scope", DamageMeter.snapshot("level").total >= 1000)
  s:cmd("meter scope level")
  t:eq("'meter scope level'", forge.settings.get("damagemeter", "scope"), "level")
  DamageMeter.nextScope()
  t:eq("nextScope cycles", forge.settings.get("damagemeter", "scope"), "session")
  s:cmd("meter reset")
  t:eq("'meter reset' clears all", DamageMeter.snapshot("level").total, 0)
  s:cmd("meter hide")
  t:eq("'meter hide'", forge.settings.get("damagemeter", "show"), false)
  s:cmd("meter show")
  -- switched off: nothing is counted
  forge.settings.set("damagemeter", "enabled", false)
  local e5 = w:newEnemy(w.archetypes.Ogre)
  w:damage(e5, 500, w.pc, w.pawn)
  t:eq("enabled=false: nothing is counted", DamageMeter.snapshot("level").total, 0)
  forge.settings.set("damagemeter", "enabled", true)
  -- the overlay draws
  forge.settings.set("damagemeter", "scope", "wave")
  w:damage(e5, 100, w.pc, w.pawn)
  s:advance(0.5)
  local draws = 0
  for _, d in ipairs(s.lastDraws or {}) do if d.fn == "DrawTextShadowed" then draws = draws + 1 end end
  t:truthy("the overlay draws text rows", draws >= 1, draws)
  local function textDraws() local n = 0; for _, d in ipairs(s.lastDraws or {}) do if d.fn == "DrawTextShadowed" then n = n + 1 end end return n end
  local shown = textDraws()
  forge.settings.set("damagemeter", "show", false)
  s:advance(0.2)
  t:truthy("show=false: the overlay's text is gone", textDraws() < shown, shown .. " -> " .. textDraws())
  t:eq("fmt", DamageMeter.fmt(12500), "12.5K")
  -- a new level starts clean
  w:newLevel()
  t:eq("a new level clears the level scope", DamageMeter.snapshot("level").total, 0)
  t:noErrors("host: no errors", s)

  -- each player keeps their own row also in client mode
  local cl = c.boot("client")
  cl.w:beginWave()
  local en = cl.w:newEnemy(cl.w.archetypes.Orc)
  cl.w:damage(en, 70, cl.w.pc, cl.w.pawn)
  t:eq("client: my hit is counted", DamageMeter.snapshot("wave").total, 70)
  t:noErrors("client: no errors", cl)
end
