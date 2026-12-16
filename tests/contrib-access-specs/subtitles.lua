-- subtitles: events become lines, the panel shows the newest ones for their lifetime, history is capped, settings and cleanup work.
return function(c)
  local t = c.t
  c.Sim.PROP_OWNERS.CurrentBreakpoint = { "DunDefBoss" }   -- like the game: only a boss class has this property
  local s = c.boot("host")
  local w = s.w
  local function last() local h = Subtitles.history(); return h[#h] end
  local function texts() local o = {}; for _, e in ipairs(Subtitles.history()) do o[#o + 1] = e.kind .. ":" .. e.text end return table.concat(o, " | ") end
  local function drawnText()
    local o = {}
    for _, d in ipairs(w.canvas.draws or {}) do if d.fn == "DrawTextShadowed" then o[#o + 1] = tostring(d.args[1]) end end
    return table.concat(o, "|")
  end

  t:truthy("Subtitles is loaded", Subtitles ~= nil)
  w:beginWave(); w:endWave()
  t:eq("off by default: events write nothing", #Subtitles.history(), 0)
  s:cmd("subtitles on")
  t:eq("the command switches it on", forge.settings.get("subtitles", "enabled"), true)

  w.gri.props.WaveNumber = 3
  w:beginWave()
  t:eq("wave start line", last() and last().text, "Wave 3 of 25 begins")
  t:eq("...of kind wave", last().kind, "wave")
  w:endWave()
  t:eq("wave end line", last().text, "Wave cleared")

  -- a boss: only the boss class counts, once per boss (notices off: bestiary announces new enemy kinds as menu notices, which are mirrored)
  forge.settings.set("subtitles", "ev_notice", false)
  local function spawn(class, props, name) local o = s:new_obj(class, props, { path = "TheWorld." .. name }); s:fire("DunDefEnemy.PostBeginPlay", o, {}); return o end
  local n0 = #Subtitles.history()
  spawn("DunDefGoblin", { Health = 10, HealthMax = 10 }, "Gob_1")
  t:eq("an ordinary enemy says nothing", #Subtitles.history(), n0)
  local boss = spawn("DunDefBoss", { Health = 9000, HealthMax = 9000, CurrentBreakpoint = 0 }, "Boss_1")
  t:eq("a boss is announced", last().text, "Boss: Boss appears")
  t:eq("...as a boss line", last().kind, "boss")
  s:fire("DunDefEnemy.PostBeginPlay", boss, {})
  t:eq("...once", #Subtitles.history(), n0 + 1)
  forge.settings.reset("subtitles", "ev_notice")

  -- drops: the quality tier setting
  forge.settings.set("subtitles", "loot_tier", "common")
  w:dropItem(); s:advance(1, { render = false })
  t:truthy("a drop above the chosen quality is announced", last().kind == "loot" and last().text:find("dropped: Test Sword", 1, true), texts())
  local before = #Subtitles.history()
  forge.settings.set("subtitles", "loot_tier", "legendary")
  w:dropItem(); s:advance(1, { render = false })
  t:eq("a drop below the chosen quality is not", #Subtitles.history(), before)
  forge.settings.reset("subtitles", "loot_tier")

  -- hero down, achievement, victory, defeat
  s:fire("DunDefPlayer.Died", w.pawn, {})
  t:eq("hero down", last().text, "A hero was defeated")
  forge.settings.set("achievements", "enabled", true)
  local nA = #Subtitles.history()
  Ach.bump("towers", 10)
  local got = {}
  for i = nA + 1, #Subtitles.history() do got[#got + 1] = Subtitles.history()[i] end
  t:eq("an unlocked achievement gives exactly one line (the notice mirror skips it)", #got, 1)
  t:eq("...with its name", got[1] and got[1].text, "Achievement: Builder")
  t:eq("...as an achievement line", got[1] and got[1].kind, "achievement")
  s:fire("DunDefGameReplicationInfo.DoLevelVictory", w.gri, {})
  t:eq("victory", last().kind, "victory")
  s:fire("Main.ShowGameOver", w.main, {})
  t:eq("defeat", last().kind, "defeat")

  -- notices of the Forge menu are mirrored (and keep working for the menu)
  ForgeMenu.flash("CHAOS: Test - something")
  t:eq("a Forge notice becomes a line", last().text, "CHAOS: Test - something")
  t:eq("...of kind notice", last().kind, "notice")
  forge.settings.set("subtitles", "ev_notice", false)
  local nN = #Subtitles.history()
  ForgeMenu.flash("another notice")
  t:eq("notices off: no line", #Subtitles.history(), nN)
  forge.settings.reset("subtitles", "ev_notice")

  -- the same line twice in a row is counted, not repeated
  Subtitles.clear()
  Subtitles.say("Hello", "info"); Subtitles.say("Hello", "info")
  t:eq("one entry", #Subtitles.history(), 1)
  t:eq("with a counter", Subtitles.history()[1].n, 2)
  t:eq("an empty line is refused", Subtitles.say("   "), false)
  t:eq("control characters are removed", (function() Subtitles.say("a\nb\tc", "info"); return last().text end)(), "a b c")
  t:eq("a very long line is cut", (function() Subtitles.say(string.rep("x", 400), "info"); return #last().text end)(), 160)

  -- the panel: newest lines, expiry, tags, position, high contrast
  Subtitles.clear()
  forge.settings.set("subtitles", "lines", 3)
  for i = 1, 5 do Subtitles.say("line " .. i, "info"); s:advance(0.1, { render = false }) end
  s:advance(0.2)
  local d = drawnText()
  t:truthy("only the newest 3 lines are drawn", d:find("line 5", 1, true) and d:find("line 4", 1, true) and d:find("line 3", 1, true) and not d:find("line 2", 1, true), d)
  t:truthy("with word tags", d:find("[INFO] line 5", 1, true), d)
  forge.settings.set("subtitles", "tags", false)
  s:advance(0.1)
  t:truthy("tags can be switched off", not drawnText():find("[INFO]", 1, true) and drawnText():find("line 5", 1, true), drawnText())
  forge.settings.reset("subtitles", "tags")
  t:eq("visible count", Subtitles.visible(), 3)
  s:advance(13)
  t:eq("lines expire after their lifetime", Subtitles.visible(), 0)
  t:eq("...the history keeps them", #Subtitles.history(), 5)
  s:advance(0.1)
  t:truthy("nothing of ours is drawn when nothing is shown", not drawnText():find("line", 1, true) and Subtitles.rect() == nil)
  forge.settings.set("subtitles", "history", 10)
  for i = 1, 25 do Subtitles.say("h" .. i, "info"); s:advance(2.5, { render = false }) end
  t:eq("the history is capped", #Subtitles.history(), 10)
  t:eq("...newest last", last().text, "h25")
  forge.settings.reset("subtitles", "history")

  -- position: bottom centre by default, inside the screen, anchors change it
  Subtitles.say("position test", "info")
  s:advance(0.1)
  local x0, y0, pw = Subtitles.rect()
  t:truthy("the panel is inside the screen (bottom centre)", x0 and x0 >= 0 and pw and math.abs(x0 + pw / 2 - 640) < 2 and y0 > 360 and y0 < 720, tostring(x0) .. "," .. tostring(y0) .. "," .. tostring(pw))
  forge.settings.set("subtitles", "anchor", "top right")
  s:advance(0.1)
  x0, y0 = Subtitles.rect()
  t:truthy("top right anchor moves it", x0 > 640 and y0 < 360, tostring(x0) .. "," .. tostring(y0))
  forge.settings.reset("subtitles", "anchor")

  -- high contrast: solid black background, white text
  forge.settings.set("subtitles", "contrast", true)
  s:advance(0.1)
  local black, white = false, false
  for _, dd in ipairs(w.canvas.draws) do
    if dd.fn == "SetDrawColor" and dd.args[1] == 0 and dd.args[2] == 0 and dd.args[3] == 0 and dd.args[4] == 255 then black = true end
    if dd.fn == "SetDrawColor" and dd.args[1] == 255 and dd.args[2] == 255 and dd.args[3] == 255 then white = true end
  end
  t:truthy("high contrast draws a solid black panel and white text", black and white)
  forge.settings.reset("subtitles", "contrast")

  -- colour roles follow the colour-blind palette
  Subtitles.say("danger", "boss")
  s:cmd("colorblind deuteranopia")
  s:advance(0.1)
  local seen = false
  local want = ForgeTheme.color("bad")
  for _, dd in ipairs(w.canvas.draws) do if dd.fn == "SetDrawColor" and dd.args[1] == math.floor(want[1]) and dd.args[2] == math.floor(want[2]) and dd.args[3] == math.floor(want[3]) then seen = true end end
  t:truthy("a boss line uses the palette's 'bad' colour", seen)
  s:cmd("colorblind off")

  -- the menu page builds with history rows; commands
  local rows = ForgeMenu.pages["Subtitles"]()
  t:truthy("the menu page has the switches and history rows", #rows >= 10, #rows)
  for i, r in ipairs(rows) do t:truthy("row " .. i .. " label works", type(r.label) == "function" and type(r.label()) == "string") end
  s:cmd("subtitles history"); t:truthy("history command logs", s:logged("the last", true))
  s:cmd("subtitles test"); t:truthy("test command adds lines", Subtitles.visible() >= 3)
  s:cmd("subtitles size 1.5"); t:near("size command", forge.settings.get("subtitles", "scale"), 1.5)
  s:cmd("subtitles clear"); t:eq("clear command", #Subtitles.history(), 0)
  forge.settings.set("subtitles", "to_log", true)
  Subtitles.say("to the log", "info")
  t:truthy("lines can also go to the Forge log", s:logged("subtitle: [INFO] to the log", true))

  -- switching off: the notice hook is put back and the panel is gone
  local flashWrapped = ForgeMenu.flash
  s:cmd("subtitles off")
  t:truthy("off: still works (a dormant pass-through when replay.lua has wrapped it)", pcall(ForgeMenu.flash, "x"))
  s:advance(3, { render = false })   -- (replay.lua wraps the notice function again within two seconds)
  t:eq("off: history cleared", #Subtitles.history(), 0)
  ForgeMenu.flash("quiet")
  t:eq("off: notices write nothing", #Subtitles.history(), 0)
  s:advance(0.5)
  t:truthy("off: nothing of ours is drawn", not drawnText():find("loud", 1, true) and Subtitles.rect() == nil)
  s:cmd("subtitles on")
  ForgeMenu.flash("loud")
  t:eq("on again: the mirror is back", last() and last().text, "loud")

  -- without the replay mod (which wraps the notice function again on its own) the original function comes back exactly
  local s3 = c.boot("single", { off = { replay = true } })
  local orig = ForgeMenu.flash
  s3:cmd("subtitles on")
  t:truthy("on: the notice function is wrapped", ForgeMenu.flash ~= orig)
  s3:cmd("subtitles off")
  t:eq("off: the original notice function is back", ForgeMenu.flash, orig)

  -- a client shows its own events too (display only)
  local sc = c.boot("client")
  sc:cmd("subtitles on")
  sc.w:beginWave()
  t:truthy("client: the wave start line is shown", Subtitles.history()[1] and Subtitles.history()[1].kind == "wave")
  t:noErrors("no mod errors on the client", sc)
end
