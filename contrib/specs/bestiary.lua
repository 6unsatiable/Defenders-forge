-- bestiary.lua (staged): entries from spawns, intel read from a live enemy, kill gates, hover card, persistence, title, commands.
return function(c)
  local t = c.t
  local s = c.boot("host")
  local w = s.w
  t:eq("the book starts empty", Bestiary.count(), 0)
  w:newLevel()
  local g = w:spawnEnemy("Goblin")
  s:advance(2, { render = false })
  t:eq("a spawn makes an entry", Bestiary.count(), 1)
  local ent = Bestiary.entry("DunDefGoblin")
  t:truthy("the entry is for the goblin class", ent)
  t:eq("seen once", ent.seen, 1)
  t:eq("health read from a live enemy", ent.hp, 100)
  t:eq("speed read from a live enemy", ent.speed, 300)
  t:eq("no kills yet", ent.kills, 0)
  local lines = Bestiary.lines("DunDefGoblin")
  t:contains("health is locked at first", lines[2], "defeat 5 more")
  t:contains("resistances are locked at first", lines[3], "defeat 25 more")
  for i = 1, 4 do local e = w:spawnEnemy("Goblin"); w:killEnemy(e) end
  w:killEnemy(g)
  t:eq("kills are counted per kind (5)", ent.kills, 5)
  t:eq("an enemy that dies twice counts once", (function() w:killEnemy(g); return ent.kills end)(), 5)
  lines = Bestiary.lines("DunDefGoblin")
  t:contains("5 kills unlock health and speed", lines[2], "Health 100")
  t:contains("...resistances still locked", lines[3], "defeat 20 more")
  forge.settings.set("bestiary", "gates", false)
  t:contains("gates off: resistances shown (unknown here)", Bestiary.lines("DunDefGoblin")[3], "unknown")
  forge.settings.set("bestiary", "gates", true)
  -- health is shown without the multipliers of other mods
  w.main.props.GlobalEnemyHealthMultiplier = 2.0
  local o = w:spawnEnemy("Ogre")
  s:advance(2, { render = false })
  t:eq("health is divided by the enemy health multiplier", Bestiary.entry("DunDefOgre").hp, 2000)
  w.main.props.GlobalEnemyHealthMultiplier = 1.0
  -- resist props the game might expose
  local sk = w:spawnEnemy("Skeleton"); sk.props.FireResistance = 0.25; sk.props.ColdResistance = -0.5
  s:advance(2, { render = false })
  forge.settings.set("bestiary", "gates", false)
  t:contains("a resist property is read when present", Bestiary.lines("DunDefSkeleton")[3], "fire 25%")
  t:contains("...negative values too", Bestiary.lines("DunDefSkeleton")[3], "cold -50%")
  -- the real damage-taken multipliers (PawnDamageResistanceModifier / TowerDamageResistanceMultiplier)
  local gb = w:spawnEnemy("Orc"); gb.props.PawnDamageResistanceModifier = 1.5; gb.props.TowerDamageResistanceMultiplier = 0.75
  s:advance(2, { render = false })
  local gl = Bestiary.lines("DunDefOrc")
  t:contains("damage taken from heroes is shown", gl[#gl - 1], "heroes x1.50")
  t:contains("...and from defenses", gl[#gl - 1], "defenses x0.75")
  forge.settings.set("bestiary", "gates", true)

  -- the hover card: the enemy under the pointer (cursor 512/1024 x 384/768 = the middle of a 1280 x 720 canvas)
  s:defineFunc("Canvas", "Project", function(self, loc) return { x = 640 + (loc.x or 0) * 0.1, y = 360 + (loc.y or 0) * 0.1, z = 1 } end)
  for _, e in ipairs(w.enemies) do e.props.Location = { x = 3000, y = 3000, z = 0 } end
  local near = w:spawnEnemy("Goblin", { x = 0, y = -600, z = -60 })     -- projects to 640, 300 (60 px above the pointer after the +60 lift: y = 360 - 60 + 6)
  near.props.Location = { x = 0, y = 0, z = -60 }                       -- z + 60 = 0 -> projected straight under the pointer
  s:advance(2, { render = false })
  s:frame(1 / 30, true)
  local function cardText()
    local text = {}
    for _, d in ipairs(w.canvas.draws) do if d.fn == "DrawTextShadowed" then text[#text + 1] = tostring(d.args[1]) end end
    local all = table.concat(text, "|")
    return all:find("Seen ", 1, true) and all or ""
  end
  local text = { cardText() }
  t:truthy("the card draws text for the hovered enemy", text[1]:find("Defeated", 1, true))
  t:contains("...with its health line", table.concat(text, "|"), "Health")
  near.props.Location = { x = 3000, y = 3000, z = 0 }
  s:advance(2, { render = false }); s:frame(1 / 30, true)
  t:eq("no card when nothing is under the pointer", cardText(), "")
  near.props.Location = { x = 0, y = 0, z = -60 }
  s:advance(2, { render = false })
  s:cmd("bestiary hud off")
  s:frame(1 / 30, true)
  t:eq("the card can be switched off", cardText(), "")
  s:cmd("bestiary hud on")
  w.main.props.NumberOfLivingEnemies = 0
  t:noErrors("no mod error", s, "bestiary")

  -- persistence and the title
  forge.settings.set("bestiary", "title_at", 4)
  for _, k in ipairs({ "Kobold", "Orc", "DarkElf", "Wyvern" }) do w:spawnEnemy(k) end
  s:advance(3, { render = false })
  t:eq("the title is claimed once", Bestiary.titled(), true)
  local s2 = c.boot("host", { data = s.data })
  t:truthy("entries survive a restart", Bestiary.count() >= 6)
  t:eq("kills survive a restart", Bestiary.entry("DunDefGoblin").kills, 5)
  -- off: nothing added
  forge.settings.set("bestiary", "enabled", false)
  local before = Bestiary.count()
  s2.w:newLevel(); s2.w:spawnEnemy("DarkElfWarrior"); s2:advance(1, { render = false })
  t:eq("off: no new entries", Bestiary.count(), before)
  forge.settings.set("bestiary", "enabled", true)

  -- commands
  for _, line in ipairs({ "bestiary", "bestiary list", "bestiary help", "bestiary stats", "bestiary goblin", "bestiary nosuchthing" }) do t:eq("'" .. line .. "' runs", s2:cmd(line), true) end
  s2:clearLogs(); s2:cmd("bestiary goblin")
  t:contains("a lookup prints the entry", s2:logText(), "Defeated 5")
  s2:clearLogs(); s2:cmd("bestiary reset")
  t:contains("reset asks first", s2:logText(), "confirm")
  t:truthy("the book is still there", Bestiary.count() > 0)
  s2:cmd("bestiary reset confirm")
  t:eq("reset confirm empties the book", Bestiary.count(), 0)
  t:noErrors("no mod error after the commands", s2, "bestiary")
end
