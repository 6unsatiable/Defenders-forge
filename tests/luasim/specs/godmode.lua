-- godmode.lua: heroes take no damage; in multiplayer only your own hero is protected.
return function(c)
  local t = c.t
  for _, mode in ipairs({ "single", "host", "client" }) do
    local s = c.boot(mode)
    local w = s.w
    t:eq(mode .. ": god mode is on by default", forge.settings.get("godmode", "enabled"), true)
    t:eq(mode .. ": 'god' command is registered", s.cmds.god ~= nil, true)
    w.pawn.props.Health = 1000
    local r = w:damage(w.pawn, 250, w.pc)
    t:eq(mode .. ": own hero takes no damage", w.pawn.props.Health, 1000)
    t:eq(mode .. ": the damage argument was set to 0", r.args.DamageAmount, 0)
    -- an enemy is not a hero
    local e = w.archetypes.Orc and w:newEnemy(w.archetypes.Orc)
    local hp = e.props.Health
    w:damage(e, 40, w.pc)
    t:eq(mode .. ": enemies still take damage", e.props.Health, hp - 40)
    -- switch off with the command
    s:cmd("god")
    t:eq(mode .. ": 'god' switches it off", forge.settings.get("godmode", "enabled"), false)
    w:damage(w.pawn, 250, w.pc)
    t:eq(mode .. ": ...and the hero takes damage again", w.pawn.props.Health, 750)
    s:cmd("god")
    t:eq(mode .. ": 'god' switches it on again", forge.settings.get("godmode", "enabled"), true)
    w.pawn.props.Health = 1000
    w:damage(w.pawn, 10, w.pc)
    t:eq(mode .. ": protected again", w.pawn.props.Health, 1000)
    -- the Summoner hero class has its own TakeDamage
    w.pawn._class = "DunDefPlayer_Summoner"
    w:damage(w.pawn, 10, w.pc)
    t:eq(mode .. ": a Summoner hero is protected too", w.pawn.props.Health, 1000)
    t:noErrors(mode .. ": no errors", s)
  end
  -- a friend is not protected by MY god mode
  local s = c.boot("host")
  local f = s.w.friend.pawn
  s.w:damage(f, 100, nil)
  t:eq("host: a friend's hero is not protected", f.props.Health, 900)
  -- the hero that is mine can change (a new level): still protected
  s.w:newLevel()
  s.w.pawn.props.Health = 500
  s.w:damage(s.w.pawn, 99, nil)
  t:eq("host: still protected after a new level", s.w.pawn.props.Health, 500)
  -- the setting is a real declared setting
  local def = forge.settings.definition("godmode", "enabled")
  t:truthy("the setting is declared as a bool", def and def.type == "bool" and def.default == true)
  -- a dedicated server has no local hero: nothing fails (NOTE: ForgeNet.localPC falls back to the first controller there, so that player counts as local)
  local d = c.boot("dedicated")
  d.w:damage(d.w.friend.pawn, 100, nil)
  t:noErrors("dedicated: no errors", d)
end
