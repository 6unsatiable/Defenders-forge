-- colorblind (staged): palettes are written into the Forge menu themes and put back, the ForgeTheme registry answers, the colours stay apart when simulated.
return function(c)
  local t = c.t
  local s = c.boot("single")
  local w = s.w
  s:advance(2, { render = false })
  t:truthy("ForgeTheme is loaded", ForgeTheme ~= nil)
  t:eq("starts with the normal palette", ForgeTheme.active(), "off")
  local gold = ForgeMenu.themeByName("gold")
  local function snap(tb) local o = {}; for k, v in pairs(tb) do o[k] = type(v) == "table" and (v[1] .. "," .. v[2] .. "," .. v[3]) or v end return o end
  local before = {}
  for _, n in ipairs({ "gold", "ocean", "crimson" }) do before[n] = snap(ForgeMenu.themeByName(n)) end
  local function same(a, b) for k, v in pairs(a) do if b[k] ~= v then return false, k end end for k, v in pairs(b) do if a[k] ~= v then return false, k end end return true end

  -- the registry
  local names = ForgeTheme.palettes()
  t:eq("five palettes", #names, 5)
  local g = ForgeTheme.color("good")
  t:eq("normal good colour (green)", g[2], 220)
  g[1] = 0
  t:eq("the registry hands out copies", ForgeTheme.color("good")[1], 120)
  t:eq("an unknown role gives the fallback", ForgeTheme.color("nothing", { 1, 2, 3 })[3], 3)
  t:eq("an unknown role without fallback is nil", ForgeTheme.color("nothing"), nil)

  -- every palette: apply, read through ForgeMenu.theme(), change the theme setting, restore
  for _, n in ipairs({ "deuteranopia", "protanopia", "tritanopia", "high contrast" }) do
    s:cmd("colorblind " .. n)
    t:eq(n .. ": active", ForgeTheme.active(), n)
    t:eq(n .. ": the setting follows", forge.settings.get("colorblind", "palette"), n)
    local want = ForgeTheme.color("good")
    local T = ForgeMenu.theme()
    t:eq(n .. ": ForgeMenu.theme().good is the palette's good", T.good[1] .. "," .. T.good[2] .. "," .. T.good[3], want[1] .. "," .. want[2] .. "," .. want[3])
    t:truthy(n .. ": the theme has a warn colour for HUD mods", T.warn ~= nil and T.info ~= nil)
    forge.settings.set("forgemenu", "theme", "ocean")
    t:eq(n .. ": also written to the other themes (ocean)", ForgeMenu.theme().good[1], want[1])
    forge.settings.set("forgemenu", "theme", "gold")
    s:advance(1)   -- the HUD mods draw with it
    t:noErrors(n .. ": the HUD draws without errors", s)
    s:cmd("colorblind off")
    for tn, was in pairs(before) do
      local ok, k = same(snap(ForgeMenu.themeByName(tn)), was)
      t:truthy(n .. ": theme " .. tn .. " is back to the original (" .. tostring(k) .. ")", ok)
    end
  end
  t:eq("the very same table object is still used", ForgeMenu.themeByName("gold"), gold)

  -- high contrast really is high contrast, every palette keeps text readable
  s:cmd("colorblind high contrast")
  local T = ForgeMenu.theme()
  t:truthy("high contrast: text on the panel has contrast of at least 7", ForgeTheme.contrast(T.text, T.bg) >= 7, ForgeTheme.contrast(T.text, T.bg))
  t:truthy("high contrast: selected text on the selection colour has at least 7", ForgeTheme.contrast(T.textSel, T.selbg) >= 7, ForgeTheme.contrast(T.textSel, T.selbg))
  t:truthy("high contrast: title on the panel has at least 7", ForgeTheme.contrast(T.title, T.bg) >= 7)
  t:eq("high contrast: the HUD panel background is black", (function()
    s:advance(1)
    for _, d in ipairs(w.canvas.draws or {}) do if d.fn == "SetDrawColor" and d.args[1] == 0 and d.args[2] == 0 and d.args[3] == 0 then return true end end
    return false
  end)(), true)
  s:cmd("colorblind off")
  for _, n in ipairs({ "gold", "ocean", "crimson" }) do
    local th = ForgeMenu.themeByName(n)
    t:truthy("normal " .. n .. " theme: text contrast >= 4.5", ForgeTheme.contrast(th.text, th.bg) >= 4.5, ForgeTheme.contrast(th.text, th.bg))
  end

  -- the meaning colours stay apart for the people they are made for (CIE76 difference of the simulated colours)
  local sims = { deuteranopia = "deut", protanopia = "prot", tritanopia = "trit" }
  local roles = { "good", "bad", "warn", "info" }
  for pal, kind in pairs(sims) do
    local r = ForgeTheme.roles(pal)
    local worst, pair = 1e9, ""
    for i = 1, #roles do for j = i + 1, #roles do
      local d = ForgeTheme.distance(ForgeTheme.simulate(r[roles[i]], kind), ForgeTheme.simulate(r[roles[j]], kind))
      if d < worst then worst, pair = d, roles[i] .. "/" .. roles[j] end
    end end
    t:truthy(pal .. ": closest pair (" .. pair .. ") differs by at least 25 when simulated, got " .. string.format("%.0f", worst), worst >= 25)
    local textOn = ForgeTheme.contrast(r.good, { 12, 10, 8 })
    t:truthy(pal .. ": the good colour is readable on the dark panel (" .. string.format("%.1f", textOn) .. ")", textOn >= 3)
  end
  -- the normal green / red pair is the problem the palettes solve
  local n = ForgeTheme.roles("off")
  t:truthy("normal good/bad are hard to tell apart for deuteranopia (difference below 25)", ForgeTheme.distance(ForgeTheme.simulate(n.good, "deut"), ForgeTheme.simulate(n.bad, "deut")) < 25)
  t:near("simulate with no type is the identity", ForgeTheme.simulate({ 10, 20, 30 })[2], 20)
  t:near("contrast of black and white is 21", ForgeTheme.contrast({ 0, 0, 0 }, { 255, 255, 255 }), 21, 0.01)
  t:near("distance of a colour with itself is 0", ForgeTheme.distance({ 5, 6, 7 }, { 5, 6, 7 }), 0)

  -- a listener hears the change, a custom palette can join, a bad one is refused
  local heard
  ForgeTheme.onChange(function(name) heard = name end)
  s:cmd("colorblind tritanopia"); t:eq("onChange fired", heard, "tritanopia")
  t:eq("a custom palette registers", ForgeTheme.register("sepia", { label = "Sepia", roles = { good = { 200, 180, 90 } }, theme = { text = { 230, 215, 180 } } }), true)
  t:eq("...and can be selected", ForgeTheme.set("sepia"), true)
  t:eq("...its good colour is served", ForgeTheme.color("good")[1], 200)
  t:eq("...and its theme colour is written", ForgeMenu.theme().text[1], 230)
  t:eq("a built-in palette cannot be replaced", ForgeTheme.register("deuteranopia", { roles = {} }), false)
  t:eq("a bad definition is refused", ForgeTheme.register("bad name!", { roles = {} }), false)
  t:eq("an unknown palette is refused", (ForgeTheme.set("nonsense")), false)
  ForgeTheme.set("off")
  t:truthy("everything is restored after the custom palette", (same(snap(ForgeMenu.themeByName("gold")), before.gold)))

  -- a stored choice is applied when the game starts (ForgeMenu comes later in the load order)
  s:close()
  local s3 = c.Sim.new{ mode = "single", mods = c.mods, seed = 3 }
  s3:seedSetting("colorblind", "palette", "protanopia")
  s3:load()
  s3.w:newLevel()
  s3:advance(2, { render = false })
  t:eq("a stored palette is active at the start", ForgeTheme.active(), "protanopia")
  t:eq("...and already written into the menu theme", ForgeMenu.theme().bad[1], 240)
  t:noErrors("the start with a stored palette is clean", s3)
  s3:close()

  -- preview card
  local s4 = c.boot("single")
  s4:cmd("colorblind deuteranopia")
  s4:cmd("colorblind preview")
  s4:advance(1)
  local texts = {}
  for _, d in ipairs(s4.w.canvas.draws or {}) do if d.fn == "DrawTextShadowed" then texts[#texts + 1] = tostring(d.args[1]) end end
  local joined = table.concat(texts, "|")
  t:truthy("the preview card is drawn with words next to the colours", joined:find("GOOD", 1, true) and joined:find("BAD", 1, true) and joined:find("As seen with deuteranopia", 1, true), joined)
  s4:advance(32, { dt = 0.5 })
  t:eq("the preview switches itself off", forge.settings.get("colorblind", "preview"), false)
  s4:cmd("colorblind test")
  t:truthy("the self check logs a result", s4:logged("closest pair", true))
  s4:cmd("colorblind sepia-nonsense")
  t:noErrors("no mod errors", s4)

  -- everything of this set on at once through a busy minute (waves, drops, deaths, menu keys): no errors, and a small per-frame cost
  local Driver = c.Sim.sys.require("driver")
  local s5 = c.boot("host")
  s5:defineFunc("Console", "InputKey", function() return false end, { "ControllerId", "Key", "Event", "AmountDepressed", "bGamepad" })
  s5:cmd("subtitles on"); s5:cmd("colorblind protanopia"); s5:cmd("colorblind preview"); s5:cmd("hudedit on")
  forge.settings.set("subtitles", "lines", 8)
  local before = {}
  for k, st in pairs(s5.stats) do before[k] = st.cpu end
  local frames0 = s5.frames
  Driver.run(s5, 90)
  local frames = s5.frames - frames0
  t:noErrors("90 busy seconds with subtitles, the HUD editor, a palette and its preview all on", s5)
  t:truthy("the subtitles collected the events of the minute", Subtitles.count() >= 10, Subtitles.count())
  for _, m in ipairs({ "forgepad", "colorblind", "hudlayout2", "subtitles" }) do
    local st = s5.stats[m]
    local ms = st and (st.cpu - (before[m] or 0)) * 1000 / frames or 0
    t:info(string.format("cost with everything on: %s %.3f ms per frame", m, ms))
    local limit = m == "hudlayout2" and 2.0 or 0.5   -- (timing is noisy when jobs run in parallel; the editor outlines every panel while it is ON: a tool state, not a play state; 0.1 ms is the target for the others)
    t:truthy(m .. ": Lua time per frame is below " .. limit .. " ms with everything on (" .. string.format("%.3f", ms) .. ")", ms < limit, ms)
  end
  for _, m in ipairs({ "forgepad", "colorblind", "hudlayout2", "subtitles" }) do
    local mx = s5:allCallsPerMinute(m)
    t:truthy(m .. ": forge.all per minute is " .. mx .. " (limit 10)", mx <= 10, mx)
  end
  s5:cmd("hudedit off"); s5:cmd("colorblind off"); s5:cmd("subtitles off")
  t:noErrors("switching everything off is clean", s5)
end
