-- HUD layout editor 2: drag the on-screen panels with the mouse.   Tested in the game (see docs/accessibility.md and docs/feature-matrix.md).
--   Console: hudedit [on|off|status|reset [panel|all]|save <name>|load <name>|delete <name>|list|grid <px>]
--   Forge menu: "HUD editor" (start, snapping, layouts you saved, reset)
-- While the editor is on every panel that is on the screen gets an outline and a name:
--   drag with the left mouse button = move (snaps to the grid and to the screen edges and centre)    wheel over a panel = bigger / smaller
--   right click on a panel = put that panel back to the automatic position and size                 arrow keys = move the last panel by one grid step
--   Escape or Enter (or "hudedit off") = finish.   The editor also ends by itself after "timeout" seconds without input.
-- It writes the settings the Forge menu's own HUD layout already uses (hudlayout: <panel>_dx / _dy shifts, and the panel's own size setting), so a layout made here
-- stays in settings.ini and works with the HUD layout page of forgemenu.lua. "save" keeps all of them under a name; "load" puts them back.
-- A panel that is not on the screen right now (the wave preview and boss banner only show during combat) can be dragged too: while the editor is on,
-- HudLayout.setPreview(true) of forgemenu.lua makes every enabled panel count as on the screen.
-- Mods with panels of their own register them:  HudEdit.register(id, { label = "Subtitles", rect = function() return x, y, w, h end,   -- canvas pixels, as last drawn
--     move = function(x, y, cw, ch) end, resize = function(dir) end, reset = function() end })   (subtitles.lua does this)
-- Cost: nothing while the editor is off (the input hook returns at once); on: about 6 canvas calls per panel.
local S = forge.settings
local MOD = "hudlayout2"
local floor, max, min, abs = math.floor, math.max, math.min, math.abs
local WHITE = { r = 1, g = 1, b = 1, a = 1 }

S.declare(MOD, {
  enabled = { type = "bool", default = true, label = "HUD editor available", order = 1, desc = "Off: the editor cannot be started" },
  grid = { type = "int", default = 10, min = 0, max = 50, step = 5, label = "Snap to grid (pixels at 1024 wide)", order = 2, desc = "0 = free movement" },
  magnet = { type = "int", default = 12, min = 0, max = 40, step = 2, label = "Stick to screen edges and centre (pixels)", order = 3, desc = "A panel within this distance of an edge or the middle jumps to it; 0 = off" },
  wheel = { type = "bool", default = true, label = "Mouse wheel resizes the panel under the pointer", desc = "Wheel up makes the panel under the pointer bigger, wheel down smaller (the size setting of the panel's mod)", order = 4 },
  block_mouse = { type = "bool", default = true, label = "Mouse clicks do not reach the game while editing", order = 5, desc = "Off: a click that is not on a panel still fires in the game" },
  labels = { type = "bool", default = true, label = "Show panel names", desc = "Writes the name of each panel on its outline", order = 6 },
  outline_alpha = { type = "int", default = 210, min = 60, max = 255, step = 15, label = "Outline strength", desc = "How strong the outlines are drawn", order = 7 },
  nudge = { type = "int", default = 10, min = 1, max = 50, step = 1, label = "Arrow key step (pixels at 1024 wide)", desc = "How far an arrow key moves the last panel", order = 8 },
  commit = { type = "number", default = 0.08, min = 0.03, max = 0.5, step = 0.01, label = "Save while dragging every (seconds)", order = 9, desc = "Each save writes settings.ini; the outline follows the mouse at once, the panel at this rate" },
  timeout = { type = "int", default = 300, min = 30, max = 1800, step = 30, label = "End the editor after this many idle seconds", order = 10, desc = "Safety net: the editor blocks mouse clicks, so it never stays on by accident" },
}, { label = "HUD editor" })
local function opt(k) return S.get(MOD, k) end

HudEdit = HudEdit or {}
local editing = false
local sel                 -- id of the last hovered / grabbed panel
local drag                -- { id, gx, gy (pointer offset inside the box), baseX, baseY, nsc, lastCommit, dx, dy, moved }
local lastInput = 0
local extras, extraOrder = {}, {}
local hoverId
local lastBoxes = {}
local note, noteAt = "", -10

function HudEdit.isOn() return editing end
function HudEdit.selected() return sel end
function HudEdit.register(id, def)
  if type(id) ~= "string" or not id:match("^[%w_]+$") or type(def) ~= "table" or type(def.rect) ~= "function" then return false end
  if not extras[id] then extraOrder[#extraOrder + 1] = id end
  extras[id] = def
  return true
end

local function say(t) forge.log("hudedit: " .. t); if ForgeMenu and ForgeMenu.flash then pcall(ForgeMenu.flash, t) end end

-- ------------------------------------------------------------------ the pointer (same way forgemenu.lua finds it)
local uiHandle
local function pointer(canvasW)
  if forge.callx then
    local ok, x, y
    if uiHandle then ok, x, y = pcall(function() local _, px, py = forge.callx(uiHandle, "GetCursorPosition", 0, 0, nil); return px, py end) end
    if not (uiHandle and ok and x) then
      uiHandle = ForgeNet and ForgeNet.first and ForgeNet.first("UIInteraction", 30) or forge.all("UIInteraction")[1]
      if uiHandle then ok, x, y = pcall(function() local _, px, py = forge.callx(uiHandle, "GetCursorPosition", 0, 0, nil); return px, py end) end
    end
    if ok and type(x) == "number" and type(y) == "number" then return x, y end
  end
  local c = forge.cursor()
  if c then
    local k = canvasW and c.w and c.w > 0 and canvasW / c.w or 1
    return c.x * k, c.y * k
  end
end

-- ------------------------------------------------------------------ the boxes on the screen
local function sget(mod, key, d) local ok, v = pcall(S.get, mod, key); if ok and v ~= nil then return v end return d end
-- every panel that can be moved right now: { id, label, x, y, w, h, kind = "layout" | "extra", widget }
local function boxes()
  local out = {}
  local pos = HudLayout and HudLayout.positions and HudLayout.positions(lastBoxes.cw, lastBoxes.ch, lastBoxes.nsc)
  if pos then
    for id, e in pairs(pos) do
      if type(e) == "table" and e.x and e.w then
        out[#out + 1] = { id = id, label = e.widget and e.widget.label or id, x = e.x, y = e.y, w = e.w, h = e.h, kind = "layout", widget = e.widget }
      end
    end
  end
  for _, id in ipairs(extraOrder) do
    local d = extras[id]
    local ok, x, y, w, h = pcall(d.rect)
    if ok and type(x) == "number" and type(w) == "number" and w > 0 then out[#out + 1] = { id = "x:" .. id, label = d.label or id, x = x, y = y, w = w, h = h, kind = "extra", def = d } end
  end
  table.sort(out, function(a, b) return a.id < b.id end)
  return out
end
local function boxAt(list, mx, my)   -- the smallest panel under the pointer
  local best, area
  for _, b in ipairs(list) do
    if mx >= b.x and mx < b.x + b.w and my >= b.y and my < b.y + b.h then
      local a = b.w * b.h
      if not best or a < area then best, area = b, a end
    end
  end
  return best
end
local function notOnScreen(list)   -- names of the enabled panels that are not drawn right now
  local have, names = {}, {}
  for _, b in ipairs(list) do have[b.id] = true end
  for _, w in ipairs(HudLayout and HudLayout.widgets and HudLayout.widgets() or {}) do
    if not have[w.id] then
      local d = S.definition(w.mod, w.scale or w.show or w.xk or w.yk or "x")
      if d or w.mod == "forgemenu" then
        local on = true
        if w.show and sget(w.mod, w.show, true) == false then on = false end
        if on then names[#names + 1] = w.label end
      end
    end
  end
  return names
end

-- ------------------------------------------------------------------ writing positions
local function setShift(id, dx, dy)
  dx, dy = floor(dx + 0.5), floor(dy + 0.5)
  if sget("hudlayout", id .. "_dx", 0) ~= dx then pcall(S.set, "hudlayout", id .. "_dx", dx) end
  if sget("hudlayout", id .. "_dy", 0) ~= dy then pcall(S.set, "hudlayout", id .. "_dy", dy) end
end
local function snapAxis(v, size, total, nsc)   -- v = top-left on one axis (canvas pixels)
  local g = opt("grid") * nsc
  if g > 0 then v = floor(v / g + 0.5) * g end
  local m = opt("magnet") * nsc
  if m > 0 then
    if abs(v) < m then v = 0
    elseif abs(v + size - total) < m then v = total - size
    elseif abs(v + size / 2 - total / 2) < m then v = (total - size) / 2 end
  end
  return max(0, min(v, total - size))
end

local function resetBox(b)
  if b.kind == "layout" then HudLayout.reset(b.id); say(b.label .. ": back to the automatic position")
  elseif b.def and b.def.reset then pcall(b.def.reset); say(b.label .. ": reset") end
end
local function resizeBox(b, dir)
  if b.kind == "layout" and b.widget and b.widget.scale then
    local d = S.definition(b.widget.mod, b.widget.scale)
    if d then pcall(S.nudge, b.widget.mod, b.widget.scale, dir) end
  elseif b.def and b.def.resize then pcall(b.def.resize, dir) end
end
local function nudgeBox(b, ddx, ddy, nsc)
  if b.kind == "layout" then
    setShift(b.id, sget("hudlayout", b.id .. "_dx", 0) + ddx, sget("hudlayout", b.id .. "_dy", 0) + ddy)
  elseif b.def and b.def.move then
    local cw = lastBoxes.cw or 1024
    pcall(b.def.move, b.x + ddx * nsc, b.y + ddy * nsc, cw, lastBoxes.ch or 768)
  end
end

-- ------------------------------------------------------------------ start / stop
local function previewPanels(v) if HudLayout and HudLayout.setPreview then pcall(HudLayout.setPreview, v and true or false) end end
function HudEdit.start()
  if not opt("enabled") then return false, "the editor is switched off in the settings" end
  if not (HudLayout and HudLayout.positions) then return false, "the Forge menu's HUD layout is not installed" end
  if ForgeMenu and ForgeMenu.isOpen and ForgeMenu.isOpen() then ForgeMenu.setOpen(false) end
  editing = true; lastInput = forge.time(); drag = nil; sel = nil
  previewPanels(true)
  say("HUD editor on: drag panels, wheel resizes, right click resets, Esc finishes")
  return true
end
function HudEdit.stop(why)
  if not editing then return end
  if drag and drag.dirty then setShift(drag.id, drag.dx, drag.dy) end
  editing, drag, sel, hoverId = false, nil, nil, nil
  previewPanels(false)
  say("HUD editor off" .. (why and (" (" .. why .. ")") or ""))
end
function HudEdit.toggle() if editing then HudEdit.stop() return true end return HudEdit.start() end

-- ------------------------------------------------------------------ input
local MOUSE = { LeftMouseButton = true, RightMouseButton = true, MouseScrollUp = true, MouseScrollDown = true }
local ARROW = { Left = { -1, 0 }, Right = { 1, 0 }, Up = { 0, -1 }, Down = { 0, 1 } }
local function boxById(id) for _, b in ipairs(lastBoxes) do if b.id == id then return b end end end
forge.hook("Console.InputKey", function(call)
  if not editing then return end
  local key = tostring(call:get("Key"))
  local ev = tonumber(call:get("Event")) or 0
  if ForgeMenu and ForgeMenu.isOpen and ForgeMenu.isOpen() then HudEdit.stop("the menu was opened"); return end
  if key == "Escape" or key == "Enter" then
    if ev == 0 then HudEdit.stop() end
    call:block(true)
    return
  end
  lastInput = forge.time()
  if MOUSE[key] then
    local cw = lastBoxes.cw
    local mx, my = pointer(cw)
    if key == "LeftMouseButton" then
      if ev == 0 and mx then
        local b = boxAt(lastBoxes, mx, my)
        if b then
          sel = b.id
          local pos = HudLayout.positions() or {}
          local e = pos[b.id]
          local nsc = lastBoxes.nsc or 1
          drag = { id = b.id, kind = b.kind, gx = mx - b.x, gy = my - b.y, w = b.w, h = b.h, nsc = nsc, lastCommit = 0, moved = false, label = b.label }
          if b.kind == "layout" then
            drag.dx0, drag.dy0 = sget("hudlayout", b.id .. "_dx", 0), sget("hudlayout", b.id .. "_dy", 0)
            drag.baseX, drag.baseY = b.x - drag.dx0 * nsc, b.y - drag.dy0 * nsc
            drag.dx, drag.dy = drag.dx0, drag.dy0
          end
        end
      elseif ev == 1 and drag then
        if drag.dirty and drag.kind == "layout" then setShift(drag.id, drag.dx, drag.dy) end
        drag = nil
      end
    elseif key == "RightMouseButton" then
      if ev == 0 and mx then local b = boxAt(lastBoxes, mx, my); if b then sel = b.id; resetBox(b) end end
    elseif opt("wheel") and ev == 0 and mx then
      local b = boxAt(lastBoxes, mx, my)
      if b then sel = b.id; resizeBox(b, key == "MouseScrollUp" and 1 or -1) end
    end
    if opt("block_mouse") or drag then call:block(true) end
    return
  end
  local arrow = ARROW[key]
  if arrow and sel then
    if ev == 0 or ev == 2 then
      local b = boxById(sel)
      if b then nudgeBox(b, arrow[1] * max(1, opt("nudge")), arrow[2] * max(1, opt("nudge")), lastBoxes.nsc or 1) end
    end
    call:block(true)
  end
end)

-- ------------------------------------------------------------------ drawing and dragging (one pass per frame, only while editing)
local cr, cg, cb, ca = -1, -1, -1, -1   -- the colour set last: a run of tiles of one colour sets it once
local function setc(cv, c, a)
  local r, g, b = floor(c[1]), floor(c[2]), floor(c[3]); a = floor(a or 255)
  if r ~= cr or g ~= cg or b ~= cb or a ~= ca then forge.call(cv, "SetDrawColor", r, g, b, a); cr, cg, cb, ca = r, g, b, a end
end
local function fillRect(cv, tex, x, y, w, h, c, a)
  if w < 0.5 or h < 0.5 then return end
  setc(cv, c, a); forge.call(cv, "SetPos", x, y); forge.call(cv, "DrawTile", tex, w, h, 0, 0, tex:get("SizeX"), tex:get("SizeY"))
end
local function outline(cv, tex, x, y, w, h, t, c, a)
  fillRect(cv, tex, x, y, w, t, c, a); fillRect(cv, tex, x, y + h - t, w, t, c, a)
  fillRect(cv, tex, x, y, t, h, c, a); fillRect(cv, tex, x + w - t, y, t, h, c, a)
end
local function text(cv, s, x, y, scale, c)
  setc(cv, c, 255); forge.call(cv, "SetPos", x, y); forge.call(cv, "DrawTextShadowed", s, false, scale, scale, false, false, WHITE, -1, -1, -1, -1)
  cr = -1   -- the text routine may leave another colour behind
end

forge.after("DunDefViewportClient.PostRender", function(call)
  if not editing then return end
  local now = forge.time()
  if now - lastInput > opt("timeout") then HudEdit.stop("idle"); return end
  local cv = call:get("Canvas"); if not cv then return end
  local tex = cv:get("DefaultTexture"); if not tex then return end
  local cw, ch = cv:get("SizeX") or 1024, cv:get("SizeY") or 768
  local nsc = forge.call(cv, "GetNudgedScaleTo768", 0.5) or 1
  cr = -1   -- (the game or another mod drew since: set the colour again)
  local list = boxes()
  list.cw, list.ch, list.nsc = cw, ch, nsc
  lastBoxes = list
  local T = (ForgeMenu and ForgeMenu.theme and ForgeMenu.theme()) or { accent = { 230, 190, 90 }, title = { 245, 205, 100 }, textSel = { 255, 240, 190 }, bg = { 12, 10, 8 }, good = { 120, 220, 130 } }
  local mx, my = pointer(cw)
  -- dragging: where the box wants to be
  local ghost
  if drag and mx then
    local dxp, dyp = mx - drag.gx, my - drag.gy
    dxp = snapAxis(dxp, drag.w, cw, nsc); dyp = snapAxis(dyp, drag.h, ch, nsc)
    ghost = { x = dxp, y = dyp }
    if drag.kind == "layout" then
      local ndx, ndy = (dxp - drag.baseX) / nsc, (dyp - drag.baseY) / nsc
      if floor(ndx + 0.5) ~= drag.dx or floor(ndy + 0.5) ~= drag.dy then drag.dx, drag.dy = floor(ndx + 0.5), floor(ndy + 0.5); drag.dirty = true; drag.moved = true end
      if drag.dirty and now - drag.lastCommit >= opt("commit") then setShift(drag.id, drag.dx, drag.dy); drag.lastCommit = now; drag.dirty = false end
    else
      local b = boxById(drag.id)
      if b and b.def and b.def.move then pcall(b.def.move, dxp, dyp, cw, ch); drag.moved = true end
    end
  end
  hoverId = nil
  if mx and not drag then local hb = boxAt(list, mx, my); hoverId = hb and hb.id; if hb then sel = sel or hb.id end end
  local a = opt("outline_alpha")
  local sc = nsc
  for _, b in ipairs(list) do
    local c = (drag and drag.id == b.id) and T.good or (b.id == hoverId and T.title) or (b.id == sel and T.textSel) or T.accent
    outline(cv, tex, b.x, b.y, b.w, b.h, max(1, 2 * sc), c, a)
    if opt("labels") then
      local lw = #b.label * 7 * sc * 0.7 + 8 * sc
      fillRect(cv, tex, b.x, b.y - 14 * sc, lw, 14 * sc, T.bg, 220)
      text(cv, b.label, b.x + 3 * sc, b.y - 14 * sc, sc * 0.6, c)
    end
  end
  if ghost then outline(cv, tex, ghost.x, ghost.y, drag.w, drag.h, max(1, sc), T.good, 255) end
  -- banner
  local bw, bh = 520 * sc, 40 * sc
  local bx = (cw - bw) / 2
  fillRect(cv, tex, bx, 2 * sc, bw, bh, T.bg, 230)
  text(cv, "HUD editor: drag a panel. Wheel: size. Right click: reset. Arrows: nudge. Esc: finish.", bx + 8 * sc, 4 * sc, sc * 0.62, T.title)
  if now - noteAt > 0.5 then   -- (the list of panels that are not drawn is looked up twice a second, not every frame)
    noteAt = now
    local miss = notOnScreen(list)
    note = #miss > 0 and ("Not on screen now: " .. table.concat(miss, ", ", 1, min(#miss, 5)) .. (#miss > 5 and ", ..." or "")) or "All enabled panels are on screen."
  end
  text(cv, note, bx + 8 * sc, 22 * sc, sc * 0.55, T.textSel)
end)

-- ------------------------------------------------------------------ saved layouts
-- data lives in forge.store, written from a per-file timer: a console command runs under another owner name than a timer (docs/api-forge.md), so the
-- commands only queue the work.
local queue = {}
local index = forge.recall("index", {}) or {}
if type(index) ~= "table" then index = {} end
local function goodName(n) n = tostring(n or ""):lower():gsub("[^%w_%-]", ""):sub(1, 20); return n ~= "" and n or nil end
local function snapshot()
  local snap = {}
  for _, w in ipairs(HudLayout and HudLayout.widgets and HudLayout.widgets() or {}) do
    snap[w.id .. "_dx"] = sget("hudlayout", w.id .. "_dx", 0)
    snap[w.id .. "_dy"] = sget("hudlayout", w.id .. "_dy", 0)
    snap[w.id .. "_mode"] = sget("hudlayout", w.id .. "_mode", "stack")
    if w.scale and S.definition(w.mod, w.scale) then snap["s:" .. w.mod .. ":" .. w.scale] = sget(w.mod, w.scale, 1) end
  end
  return snap
end
local function applySnapshot(snap)
  local n = 0
  for k, v in pairs(snap) do
    local mod, key = "hudlayout", k
    local m2, k2 = k:match("^s:([^:]+):(.+)$")
    if m2 then mod, key = m2, k2 end
    if S.definition(mod, key) and sget(mod, key) ~= v then local ok = pcall(S.set, mod, key, v); if ok then n = n + 1 end end
  end
  return n
end
local function hasName(n) for _, x in ipairs(index) do if x == n then return true end end return false end
local function process(op)
  local name = op.name
  if op.kind == "save" then
    forge.store("p_" .. name, snapshot())
    if not hasName(name) then index[#index + 1] = name; table.sort(index); forge.store("index", index) end
    say("layout '" .. name .. "' saved")
  elseif op.kind == "load" then
    local snap = forge.recall("p_" .. name)
    if type(snap) ~= "table" then say("no saved layout called '" .. name .. "'") return end
    say("layout '" .. name .. "' loaded (" .. applySnapshot(snap) .. " settings changed)")
  elseif op.kind == "delete" then
    for i = #index, 1, -1 do if index[i] == name then table.remove(index, i) end end
    forge.store("index", index); forge.store("p_" .. name, false)
    say("layout '" .. name .. "' deleted")
  end
end
forge.every(0.25, function()
  if #queue == 0 then return end
  local op = table.remove(queue, 1)
  local ok, err = pcall(process, op)
  if not ok then forge.log("hudedit: " .. tostring(err)) end
end)
function HudEdit.save(name) name = goodName(name); if not name then return false end queue[#queue + 1] = { kind = "save", name = name }; return true end
function HudEdit.load(name) name = goodName(name); if not name then return false end queue[#queue + 1] = { kind = "load", name = name }; return true end
function HudEdit.delete(name) name = goodName(name); if not name then return false end queue[#queue + 1] = { kind = "delete", name = name }; return true end
function HudEdit.layouts() local l = {}; for i, n in ipairs(index) do l[i] = n end return l end
function HudEdit.resetAll()
  if HudLayout and HudLayout.widgets then for _, w in ipairs(HudLayout.widgets()) do HudLayout.reset(w.id) end end
  for _, id in ipairs(extraOrder) do local d = extras[id]; if d.reset then pcall(d.reset) end end   -- panels of other mods (subtitles)
end

forge.command("hudedit", function(args)
  local a, rest = tostring(args or ""):match("^%s*(%S*)%s*(.-)%s*$")
  a = a:lower()
  if a == "" then
    local ok, why = HudEdit.toggle(); if not ok then forge.log("hudedit: " .. tostring(why)) end
  elseif a == "on" then local ok, why = HudEdit.start(); if not ok then forge.log("hudedit: " .. tostring(why)) end
  elseif a == "off" then HudEdit.stop()
  elseif a == "reset" then
    if rest == "" or rest == "all" then HudEdit.resetAll(); forge.log("hudedit: every panel is back to the automatic layout")
    else HudLayout.reset(rest); forge.log("hudedit: " .. rest .. " reset") end
  elseif a == "save" or a == "load" or a == "delete" then
    if not goodName(rest) then forge.log("hudedit: " .. a .. " needs a name (letters, digits, - and _)") else HudEdit[a](rest); forge.log("hudedit: " .. a .. " " .. goodName(rest) .. " queued") end
  elseif a == "list" then
    forge.log("hudedit: saved layouts: " .. (#index > 0 and table.concat(index, ", ") or "(none)"))
  elseif a == "grid" then
    local n = tonumber(rest); if n then forge.log("hudedit: grid " .. S.set(MOD, "grid", n)) else forge.log("hudedit: grid is " .. opt("grid")) end
  else
    forge.log(string.format("hudedit: %s; %d panel(s) outlined, %d of your own; saved layouts: %d. Usage: hudedit [on|off|reset [panel|all]|save|load|delete <name>|list|grid <px>]",
      editing and "ON" or "off", #lastBoxes, #extraOrder, #index))
  end
end)

if ForgeKeys and ForgeKeys.register then
  forge.timer(1, function()
    if ForgeKeys and ForgeKeys.register then
      ForgeKeys.register("hudedit_toggle", { label = "HUD editor on / off", default = "None", group = "Screen", desc = "Starts or ends the mouse layout editor",
        action = function() local ok, why = HudEdit.toggle(); if not ok then return why end return editing and "HUD editor on" or "HUD editor off" end })
    end
  end)
end

local function onForgeMenu(fn) if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end end
onForgeMenu(function() ForgeMenu.page("HUD editor", function()
  local rows = {
    { label = function() return editing and "Finish editing" or "Start the editor (drag panels with the mouse)" end, kind = "action",
      enter = function() local ok, why = HudEdit.toggle(); if not ok then say(why) end end,
      hint = function() return "The menu closes; Escape ends the editor. Wheel resizes, right click resets a panel" end },
    { label = function() return "Snap to grid: " .. opt("grid") end, kind = "num", name = "Snap to grid", value = function() return tostring(opt("grid")) end,
      left = function() S.nudge(MOD, "grid", -1) end, right = function() S.nudge(MOD, "grid", 1) end, enter = function() S.nudge(MOD, "grid", 1) end },
    { label = function() return "Stick to edges: " .. opt("magnet") end, kind = "num", name = "Stick to edges", value = function() return tostring(opt("magnet")) end,
      left = function() S.nudge(MOD, "magnet", -1) end, right = function() S.nudge(MOD, "magnet", 1) end, enter = function() S.nudge(MOD, "magnet", 1) end },
    { header = "Saved layouts", label = function() return "Saved layouts" end },
  }
  for _, slot in ipairs({ "slot1", "slot2", "slot3" }) do
    rows[#rows + 1] = { label = function() return "Save the layout to " .. slot .. (hasName(slot) and " (replace)" or "") end, kind = "action", enter = function() HudEdit.save(slot) end }
    rows[#rows + 1] = { label = function() return "Load " .. slot .. (hasName(slot) and "" or " (empty)") end, kind = "action", enter = function() if hasName(slot) then HudEdit.load(slot) else say(slot .. " is empty") end end }
  end
  rows[#rows + 1] = { label = function() return "Named layouts: " .. (#index > 0 and table.concat(index, ", ") or "none (console: hudedit save <name>)") end, kind = "info" }
  rows[#rows + 1] = { header = "", label = function() return "" end }
  rows[#rows + 1] = { label = function() return "Every panel back to the automatic layout" end, kind = "action", danger = true, enter = function() HudEdit.resetAll(); say("HUD layout reset") end }
  return rows
end, { group = "Screen", info = "Drag the on-screen panels with the mouse" }) end)
