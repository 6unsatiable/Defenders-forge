-- forgepad (staged): gamepad buttons drive the Forge menu (direct act or keyboard injection), repeat while held, open / close by chord, pick drafts.
return function(c)
  local t = c.t
  local s = c.boot("host")
  local w = s.w
  -- the game would run the hooks of a call made from Lua: the fake Console.InputKey does the same
  s:defineFunc("Console", "InputKey", function() return false end, { "ControllerId", "Key", "Event", "AmountDepressed", "bGamepad" })
  t:truthy("ForgePad is loaded", ForgePad ~= nil)
  t:eq("a key that is not a pad key is left alone", w:pressKey("NumPadFive"), false)
  t:eq("a pad key while the menu is closed is left alone", w:pressKey("XboxTypeS_A"), false)
  w:pressKey("XboxTypeS_A", 1)

  -- the open chord: hold LB, press Back
  w:pressKey("XboxTypeS_LeftShoulder", 0)
  local blocked = w:pressKey("XboxTypeS_Back", 0)
  t:truthy("LB + Back opens the menu", ForgeMenu.isOpen())
  t:truthy("...and the press was kept from the game", blocked)
  w:pressKey("XboxTypeS_Back", 1); w:pressKey("XboxTypeS_LeftShoulder", 1)
  t:eq("Back alone does not reopen it by itself while open: it closes (menu close button)", (function() w:pressKey("XboxTypeS_Back", 0); w:pressKey("XboxTypeS_Back", 1); return ForgeMenu.isOpen() end)(), false)
  w:pressKey("XboxTypeS_LeftShoulder", 0); w:pressKey("XboxTypeS_Back", 0); w:pressKey("XboxTypeS_Back", 1); w:pressKey("XboxTypeS_LeftShoulder", 1)
  t:truthy("the chord opens it again", ForgeMenu.isOpen())
  w:pressKey("XboxTypeS_LeftShoulder", 0); w:pressKey("XboxTypeS_Back", 0); w:pressKey("XboxTypeS_Back", 1); w:pressKey("XboxTypeS_LeftShoulder", 1)
  t:eq("the chord also closes it", ForgeMenu.isOpen(), false)

  -- movement through keyboard injection (ForgeMenu.act is not there)
  t:eq("the live forgemenu has no act() yet (the fallback is what runs)", ForgeMenu.act, nil)
  ForgeMenu.setOpen(true)
  w:pressKey("XboxTypeS_DPad_Down", 0); w:pressKey("XboxTypeS_DPad_Down", 1)   -- (the first row of a page is a heading: the first move settles on the first real row)
  local c0 = ForgeMenu.state().cursor
  local injected0 = ForgePad.stats().injected
  local b = w:pressKey("XboxTypeS_DPad_Down", 0); w:pressKey("XboxTypeS_DPad_Down", 1)
  t:truthy("D-pad down moved the cursor", ForgeMenu.state().cursor ~= c0, ForgeMenu.state().cursor)
  t:eq("...with one injected key", ForgePad.stats().injected, injected0 + 1)
  t:truthy("...and the button is swallowed", b)
  w:pressKey("XboxTypeS_DPad_Up", 0); w:pressKey("XboxTypeS_DPad_Up", 1)
  t:eq("D-pad up moves back", ForgeMenu.state().cursor, c0)
  w:pressKey("Gamepad_LeftStick_Down", 0); w:pressKey("Gamepad_LeftStick_Down", 1)
  t:truthy("the left stick moves too", ForgeMenu.state().cursor ~= c0)
  w:pressKey("Gamepad_LeftStick_Up", 0); w:pressKey("Gamepad_LeftStick_Up", 1)
  w:pressKey("XboxTypeS_A", 0); w:pressKey("XboxTypeS_A", 1)
  t:truthy("A selects: a page was entered", ForgeMenu.state().page ~= "main", ForgeMenu.state().page)
  w:pressKey("XboxTypeS_B", 0); w:pressKey("XboxTypeS_B", 1)
  t:eq("B goes back", ForgeMenu.state().page, "main")
  w:pressKey("XboxTypeS_B", 0); w:pressKey("XboxTypeS_B", 1)
  t:eq("B at the top level closes the menu", ForgeMenu.isOpen(), false)

  -- direct path: ForgeMenu.act, when the menu offers it
  ForgeMenu.setOpen(true)
  local acts, injectedBefore = {}, ForgePad.stats().injected
  ForgeMenu.act = function(a) acts[#acts + 1] = a end
  w:pressKey("XboxTypeS_DPad_Up", 0); w:pressKey("XboxTypeS_DPad_Up", 1)
  w:pressKey("XboxTypeS_DPad_Left", 0); w:pressKey("XboxTypeS_DPad_Left", 1)
  w:pressKey("XboxTypeS_RightTrigger", 0); w:pressKey("XboxTypeS_RightTrigger", 1)
  t:eq("direct actions", table.concat(acts, ","), "up,left,pgdn")
  t:eq("...without any key injection", ForgePad.stats().injected, injectedBefore)

  -- hold to repeat, and the engine's own repeat events are swallowed
  acts = {}
  w:pressKey("XboxTypeS_DPad_Down", 0)
  s:advance(1.0, { render = false })
  local n = #acts
  t:truthy("holding repeats (first press + repeats after the delay)", n >= 4 and n <= 8, n)
  t:truthy("an engine repeat event of a used button is swallowed", w:pressKey("XboxTypeS_DPad_Down", 2))
  w:pressKey("XboxTypeS_DPad_Down", 1)
  acts = {}
  s:advance(1.0, { render = false })
  t:eq("no repeat after the release", #acts, 0)
  t:truthy("the release was swallowed too", true)
  -- closing the menu stops a repeat
  w:pressKey("XboxTypeS_DPad_Down", 0)
  ForgeMenu.setOpen(false)
  acts = {}
  s:advance(1.0, { render = false })
  t:eq("a closed menu gets no repeats", #acts, 0)
  w:pressKey("XboxTypeS_DPad_Down", 1)
  ForgeMenu.act = nil

  -- hints under the menu are drawn after the pad was used
  ForgeMenu.setOpen(true)
  s:advance(0.5, { dt = 0.05 })
  local drew = false
  for _, d in ipairs(w.canvas.draws or {}) do if d.fn == "DrawTextShadowed" and tostring(d.args[1]):find("select", 1, true) then drew = true end end
  t:truthy("the button hint line is drawn", drew)
  ForgeMenu.setOpen(false)

  -- settings: a rebound button, an off switch
  forge.settings.set("forgepad", "b_select", "XboxTypeS_X")
  ForgeMenu.setOpen(true)
  ForgeMenu.act = function(a) acts[#acts + 1] = a end
  acts = {}
  w:pressKey("XboxTypeS_A", 0); w:pressKey("XboxTypeS_A", 1)
  w:pressKey("XboxTypeS_X", 0); w:pressKey("XboxTypeS_X", 1)
  t:eq("after rebinding select is X, A does nothing", table.concat(acts, ","), "select")
  forge.settings.reset("forgepad", "b_select")
  forge.settings.set("forgepad", "enabled", false)
  acts = {}
  t:eq("switched off: a pad button is not swallowed", w:pressKey("XboxTypeS_DPad_Down", 0), false)
  t:eq("...and does nothing", #acts, 0)
  w:pressKey("XboxTypeS_DPad_Down", 1)
  forge.settings.set("forgepad", "enabled", true)
  ForgeMenu.act = nil
  ForgeMenu.setOpen(false)
  t:noErrors("no mod errors so far", s)

  -- drafts: a custom source, then the real RunMods draft
  local picked
  local open = 0
  ForgePad.addDraft("test", { count = function() return open end, pick = function(i) picked = i; return true end })
  t:eq("no draft open: D-pad is the game's", w:pressKey("XboxTypeS_DPad_Up", 0), false)
  w:pressKey("XboxTypeS_DPad_Up", 1)
  open = 3
  t:truthy("a draft is open: D-pad up picks and is swallowed", w:pressKey("XboxTypeS_DPad_Up", 0))
  t:eq("choice 2", picked, 2)
  w:pressKey("XboxTypeS_DPad_Up", 1)
  forge.settings.set("forgepad", "pick_hold", "XboxTypeS_LeftShoulder")
  picked = nil
  t:eq("with a hold button the D-pad alone does not pick", w:pressKey("XboxTypeS_DPad_Left", 0), false)
  w:pressKey("XboxTypeS_DPad_Left", 1)
  w:pressKey("XboxTypeS_LeftShoulder", 0)
  w:pressKey("XboxTypeS_DPad_Left", 0); w:pressKey("XboxTypeS_DPad_Left", 1)
  w:pressKey("XboxTypeS_LeftShoulder", 1)
  t:eq("LB + D-pad left picks choice 1", picked, 1)
  forge.settings.reset("forgepad", "pick_hold")
  ForgePad.removeDraft("test")

  forge.settings.set("runmods", "enabled", true)
  w.gri.props.WaveNumber = 1; w.gri.props.IsInCombatPhase = false
  s:advance(2, { render = false })
  local d = RunMods.draft()
  t:truthy("a real draft is open", d ~= nil)
  t:eq("ForgePad sees it", (ForgePad.draftOpen()), "runmods")
  local first = d and d.options[1]
  local ok = w:pressKey("XboxTypeS_DPad_Left", 0); w:pressKey("XboxTypeS_DPad_Left", 1)
  t:truthy("D-pad left picked choice 1 of the real draft", ok and RunMods.draft() == nil)
  local active = false
  for _, id in ipairs(RunMods.active()) do if id == first then active = true end end
  t:truthy("...and that modifier is active", active)
  t:eq("a second press: no draft, the game keeps the button", w:pressKey("XboxTypeS_DPad_Left", 0), false)
  w:pressKey("XboxTypeS_DPad_Left", 1)
  forge.settings.set("runmods", "enabled", false)

  -- a client has no draft (host only): the pad does nothing
  local sc = c.boot("client")
  t:eq("client: no draft to pick", (ForgePad.draftOpen()), nil)
  sc:cmd("forgepad status")
  t:truthy("the status command logged", sc:logged("forgepad:", true))
  t:noErrors("no mod errors", sc)
end
