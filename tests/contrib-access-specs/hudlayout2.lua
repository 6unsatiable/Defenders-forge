-- hudlayout2 (staged): the mouse editor moves, resizes and resets panels through the hudlayout settings; layouts are saved and loaded; input is handled safely.
return function(c)
  local t = c.t
  local s = c.boot("single")
  local w = s.w
  local px, py = 640, 360
  s:defineFunc("UIInteraction", "GetCursorPosition", function() return true, px, py end)
  local function box(id) local p = HudLayout.positions() or {}; return p[id] end
  local function H(k, d) return forge.settings.get("hudlayout", k) end

  s:advance(1)
  local st = box("status")
  t:truthy("the status panel is on the screen", st ~= nil)
  t:eq("not editing at the start", HudEdit.isOn(), false)
  t:eq("a mouse click is not touched while the editor is off", w:pressKey("LeftMouseButton", 0), false)
  w:pressKey("LeftMouseButton", 1)

  -- start
  local previewed
  HudLayout.setPreview = function(v) previewed = v end   -- (forgemenu.lua does not offer it yet: a stand-in)
  s:cmd("hudedit on")
  t:eq("editing", HudEdit.isOn(), true)
  t:eq("setPreview(true) was called when the menu offers it", previewed, true)
  forge.settings.set("hudlayout2", "grid", 0); forge.settings.set("hudlayout2", "magnet", 0)
  s:advance(0.3)
  st = box("status")
  local d = {}
  for _, dd in ipairs(w.canvas.draws) do if dd.fn == "DrawTextShadowed" then d[#d + 1] = tostring(dd.args[1]) end end
  d = table.concat(d, "|")
  t:truthy("the banner and the panel names are drawn", d:find("HUD editor", 1, true) and d:find("Status panel", 1, true), d)

  -- drag the status panel 100 px to the right and 40 px down
  local dx0, dy0 = H("status_dx"), H("status_dy")
  px, py = st.x + 10, st.y + 10
  s:advance(0.1)
  t:truthy("the click on a panel is swallowed", w:pressKey("LeftMouseButton", 0))
  local changes = 0
  forge.settings.onchange("hudlayout", function() changes = changes + 1 end)
  for i = 1, 15 do px, py = px + 100 / 15, py + 40 / 15; s:advance(1 / 30) end
  s:advance(0.3)
  t:truthy("the release is swallowed", w:pressKey("LeftMouseButton", 1))
  s:advance(0.3)
  t:near("dx moved by about 100", H("status_dx") - dx0, 100, 3)
  t:near("dy moved by about 40", H("status_dy") - dy0, 40, 3)
  local moved = box("status")
  t:near("the panel really is 100 px further right", moved.x - st.x, 100, 4)
  t:near("...and 40 px lower", moved.y - st.y, 40, 4)
  t:truthy("settings.ini is not written every frame (" .. changes .. " changes)", changes <= 16, changes)
  t:truthy("the other panels were not moved", H("wave_dx") == 0 and H("eff_dx") == 0)

  -- grid and screen-edge magnet
  forge.settings.set("hudlayout2", "grid", 50); forge.settings.set("hudlayout2", "magnet", 0)
  local b = box("status")
  px, py = b.x + 5, b.y + 5
  s:advance(0.1)
  w:pressKey("LeftMouseButton", 0)
  px = px + 123; py = py + 77
  s:advance(0.4)
  w:pressKey("LeftMouseButton", 1)
  s:advance(0.3)
  local b2 = box("status")
  local function offGrid(v) local r = v % 50; return math.min(r, 50 - r) end
  t:truthy("with a 50 grid the panel's x is a multiple of 50 (within a pixel)", offGrid(b2.x) <= 1, b2.x)
  t:truthy("...and its y", offGrid(b2.y) <= 1, b2.y)
  forge.settings.set("hudlayout2", "grid", 0); forge.settings.set("hudlayout2", "magnet", 20)
  b = box("status")
  px, py = b.x + 5, b.y + 5
  s:advance(0.1)
  w:pressKey("LeftMouseButton", 0)
  px = 5 + 5; py = b.y + 5   -- the pointer holds the panel 5 px from its left edge: the box wants x = 5
  s:advance(0.4)
  w:pressKey("LeftMouseButton", 1)
  s:advance(0.3)
  t:near("a panel within the magnet distance of the left edge jumps to it", box("status").x, 0, 0.6)
  forge.settings.set("hudlayout2", "magnet", 0)

  -- the wheel resizes the panel under the pointer, right click resets it
  b = box("status")
  px, py = b.x + 5, b.y + 5
  s:advance(0.1)
  local sc0 = forge.settings.get("hud", "scale")
  t:truthy("a wheel step is swallowed", w:pressKey("MouseScrollUp", 0))
  t:near("wheel up makes the panel's size setting one step bigger", forge.settings.get("hud", "scale"), sc0 + 0.1, 1e-6)
  w:pressKey("MouseScrollDown", 0); w:pressKey("MouseScrollDown", 0)
  t:near("wheel down makes it smaller", forge.settings.get("hud", "scale"), sc0 - 0.1, 1e-6)
  b = box("status"); px, py = b.x + 5, b.y + 5; s:advance(0.1)
  w:pressKey("RightMouseButton", 0)
  t:eq("right click resets the shift", H("status_dx"), 0)
  t:eq("...and the size", forge.settings.get("hud", "scale"), 1.0)

  -- arrows nudge the last panel
  b = box("status"); px, py = b.x + 5, b.y + 5; s:advance(0.1)
  w:pressKey("LeftMouseButton", 0); w:pressKey("LeftMouseButton", 1)   -- select it
  t:truthy("an arrow key is swallowed while a panel is selected", w:pressKey("Right", 0))
  t:eq("...and nudges by the step", H("status_dx"), 10)
  w:pressKey("Down", 0)
  t:eq("down nudges dy", H("status_dy"), 10)
  forge.settings.set("hudlayout2", "nudge", 25); w:pressKey("Left", 0)
  t:eq("the arrow step is a setting", H("status_dx"), -15)
  forge.settings.reset("hudlayout2", "nudge")
  HudLayout.reset("status")

  -- mouse blocking off: a click on empty space goes to the game
  px, py = 5, 715; s:advance(0.1)
  t:truthy("a click on empty space is swallowed by default", w:pressKey("LeftMouseButton", 0))
  w:pressKey("LeftMouseButton", 1)
  forge.settings.set("hudlayout2", "block_mouse", false)
  t:eq("with block_mouse off it reaches the game", w:pressKey("LeftMouseButton", 0), false)
  w:pressKey("LeftMouseButton", 1)
  forge.settings.reset("hudlayout2", "block_mouse")

  -- Escape ends it and is swallowed
  t:truthy("Escape is swallowed", w:pressKey("Escape", 0))
  t:eq("Escape ends the editor", HudEdit.isOn(), false)
  t:eq("setPreview(false) on the way out", previewed, false)
  t:eq("a click is the game's again", w:pressKey("LeftMouseButton", 0), false)
  w:pressKey("LeftMouseButton", 1)

  -- opening the menu ends it; the idle timeout ends it
  s:cmd("hudedit on")
  ForgeMenu.setOpen(true)
  w:pressKey("MouseX", 4)
  t:eq("the editor ends when the menu is opened", HudEdit.isOn(), false)
  s:cmd("hudedit off")
  s:cmd("hudedit on"); forge.settings.set("hudlayout2", "timeout", 30)
  s:advance(31, { dt = 0.5 })
  t:eq("idle timeout ends the editor", HudEdit.isOn(), false)
  forge.settings.reset("hudlayout2", "timeout")
  forge.settings.set("hudlayout2", "enabled", false)
  s:cmd("hudedit on")
  t:eq("switched off: it does not start", HudEdit.isOn(), false)
  forge.settings.reset("hudlayout2", "enabled")
  HudLayout.setPreview = nil

  -- a panel of another mod (subtitles) is draggable too, through HudEdit.register
  s:cmd("subtitles on")
  Subtitles.say("drag me", "info")
  s:advance(2)
  s:cmd("hudedit on")
  s:advance(0.3)
  local list = {}
  local found
  for _, dd in ipairs(w.canvas.draws) do if dd.fn == "DrawTextShadowed" and tostring(dd.args[1]) == "Subtitles" then found = true end end
  t:truthy("the subtitles panel is outlined with its name", found)
  local offx0, offy0 = forge.settings.get("subtitles", "off_x"), forge.settings.get("subtitles", "off_y")
  local rx, ry, rw, rh = Subtitles.rect()
  t:truthy("the subtitles panel has a rectangle", rx ~= nil)
  px, py = rx + 20, ry + 5
  s:advance(0.2)
  w:pressKey("LeftMouseButton", 0)
  px, py = px + 60, py - 50
  s:advance(0.4)
  w:pressKey("LeftMouseButton", 1)
  s:advance(0.3)
  t:truthy("dragging the subtitles panel changed its own position settings", forge.settings.get("subtitles", "off_x") ~= offx0 or forge.settings.get("subtitles", "off_y") ~= offy0,
    forge.settings.get("subtitles", "off_x") .. "," .. forge.settings.get("subtitles", "off_y"))
  s:cmd("hudedit off")
  s:cmd("subtitles off")

  -- saved layouts
  forge.settings.set("hudlayout", "status_dx", 120); forge.settings.set("hudlayout", "eff_dy", -30); forge.settings.set("hud", "scale", 1.4)
  s:cmd("hudedit save mine")
  s:advance(0.6, { render = false })
  t:truthy("the layout is listed", (function() for _, n in ipairs(HudEdit.layouts()) do if n == "mine" then return true end end end)())
  HudEdit.resetAll(); forge.settings.reset("hud", "scale")
  t:eq("reset puts the shift back", H("status_dx"), 0)
  s:cmd("hudedit load mine")
  s:advance(0.6, { render = false })
  t:eq("load restores the shift", H("status_dx"), 120)
  t:eq("...the other panel's shift", H("eff_dy"), -30)
  t:near("...and the size setting of the panel's mod", forge.settings.get("hud", "scale"), 1.4)
  s:cmd("hudedit load nothere"); s:advance(0.6, { render = false })
  t:truthy("an unknown layout is reported", s:logged("no saved layout", true))
  s:cmd("hudedit save bad name!"); s:advance(0.6, { render = false })
  t:truthy("a name with odd characters is cleaned", (function() for _, n in ipairs(HudEdit.layouts()) do if n == "badname" then return true end end end)())
  -- survives a restart
  local data = s.data
  s:close()
  local s2 = c.Sim.new{ mode = "single", mods = c.mods, seed = 3, data = data }
  s2:load(); s2.w:newLevel()
  t:truthy("saved layouts survive a restart", (function() for _, n in ipairs(HudEdit.layouts()) do if n == "mine" then return true end end end)())
  s2:cmd("hudedit delete mine"); s2:advance(0.6, { render = false })
  t:truthy("a layout can be deleted", (function() for _, n in ipairs(HudEdit.layouts()) do if n == "mine" then return false end end return true end)())
  s2:cmd("hudedit list"); s2:cmd("hudedit"); s2:cmd("hudedit off"); s2:cmd("hudedit grid 20"); s2:cmd("hudedit reset all"); s2:cmd("hudedit reset status")
  t:eq("the grid command", forge.settings.get("hudlayout2", "grid"), 20)
  local rows = ForgeMenu.pages["HUD editor"]()
  for i, r in ipairs(rows) do t:truthy("menu row " .. i .. " label works", type(r.label) == "function" and type(r.label()) == "string") end
  t:noErrors("no mod errors", s2)
end
