-- chaos.lua: a random modifier every wave (host only), cleared at the wave end and when switched off.
return function(c)
  local t = c.t
  local P = "GlobalEnemyHealthMultiplier"
  -- host: every modifier by number
  local s = c.boot("host")
  local w, m = s.w, s.w.main
  t:eq("off by default", ChaosMods.isOn(), false)
  s:cmd("chaos 4")   -- Iron Horde
  t:eq("'chaos 4' rolled Iron Horde", ChaosMods.current().name, "Iron Horde")
  t:near("Iron Horde: enemy health x2", m.props[P], 2.0)
  w:beginWave(); w:endWave()
  t:eq("the wave end clears the modifier", ChaosMods.current(), nil)
  t:eq("...and the health factor", m.props[P], 1.0)
  s:cmd("chaos 3")   -- Glass Cannons
  t:near("Glass Cannons: damage x2", m.props.GlobalEnemyDamageMultiplier, 2.0)
  t:near("Glass Cannons: health x0.5", m.props[P], 0.5)
  s:cmd("chaos off")
  t:eq("'chaos off' restores damage", m.props.GlobalEnemyDamageMultiplier, 1.0)
  t:eq("'chaos off' restores health", m.props[P], 1.0)
  -- settings are used
  forge.settings.set("chaos", "health_high", 3)
  s:cmd("chaos 4")
  t:near("health_high setting", m.props[P], 3.0)
  ChaosMods.clear()
  -- sprint: speed through AdditionalSpeedMultiplier and is taken off again
  s:cmd("chaos 6")
  t:near("Sprint: speed x1.5", w.pawn.props.AdditionalSpeedMultiplier, 1.5)
  s:cmd("chaos off")
  t:near("Sprint ends: speed back to 1", w.pawn.props.AdditionalSpeedMultiplier, 1.0, 1e-9)
  -- enemy swaps
  s:cmd("chaos on")
  t:eq("'chaos on' switches it on", ChaosMods.isOn(), true)
  s:cmd("chaos 1")   -- Ogre Stampede
  local e = w:spawnEnemy("Goblin")
  t:eq("Ogre Stampede: a goblin spawns as an ogre", e._class, "DunDefOgre")
  local k = w:spawnEnemy("Kobold")
  t:eq("...a kobold too", k._class, "DunDefOgre")
  local o = w:spawnEnemy("Orc")
  t:eq("...an orc is left alone", o._class, "DunDefOrc")
  s:cmd("chaos off")
  t:eq("after 'chaos off' goblins are goblins", w:spawnEnemy("Goblin")._class, "DunDefGoblin")
  -- a wave start rolls one when on
  ChaosMods.set(true)
  w:beginWave()
  t:truthy("BeganCombatPhase rolls a modifier when chaos is on", ChaosMods.current())
  w:endWave()
  ChaosMods.set(false)
  w:beginWave()
  t:eq("...and not when it is off", ChaosMods.current(), nil)
  w:endWave()
  -- turning it off through the settings (menu) also clears
  ChaosMods.set(true); s:cmd("chaos 4")
  forge.settings.set("chaos", "enabled", false)
  t:eq("switching off in the settings clears the modifier", m.props[P], 1.0)
  -- the menu page
  t:truthy("a Forge menu page exists", ForgeMenu.pages["Chaos waves"])
  t:noErrors("host: no errors", s)

  -- client: never rolls
  local cl = c.boot("client")
  cl:cmd("chaos on")
  t:eq("client: 'chaos on' is refused", ChaosMods.isOn(), false)
  t:truthy("client: the refusal is logged", cl:logged("only works when you are the host", true))
  cl:cmd("chaos 4")
  t:eq("client: no modifier rolled", ChaosMods.current(), nil)
  t:eq("client: Main untouched", cl.w.main.props[P], 1.0)
  ChaosMods.set(true)
  cl.w:beginWave()
  t:eq("client: a wave start rolls nothing even when the setting is on", ChaosMods.current(), nil)
  t:noErrors("client: no errors", cl)
  -- single player is a host
  local sp = c.boot("single")
  sp:cmd("chaos 4")
  t:near("single player: works", sp.w.main.props[P], 2.0)
end
