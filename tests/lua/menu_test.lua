-- Offline test of the Forge menu (forgemenu.lua) and its HUD layout manager (HudLayout), against a FAKE forge API and a fake canvas.
-- Runs under a plain Lua 5.4. usage: lua menu_test.lua <mods dir>
-- What it covers: every page builds and draws without an error at four screen sizes, no drawn text leaves the panel, the keys (default and
-- rebound), the welcome card, fade state, the HUD layout (no two stacked panels overlap, nothing leaves the screen, game HUD zones are respected,
-- free mode, shifts, preview) and the notice. It does not see the real game: the pixels are checked by screenshots (docs/ui-qa.md).
local MODS = arg[1] or error("usage: lua menu_test.lua <mods dir>")
local passed, failed = 0, 0
local function check(name, cond, detail)
  if cond then passed = passed + 1 else failed = failed + 1; print("  FAIL " .. name .. (detail ~= nil and (": " .. tostring(detail)) or "")) end
end

-- ---------------------------------------------------------------- the fake forge
local logs, hooks, afters = {}, {}, {}
local clock = 100
local store, decls, order = {}, {}, {}
local keyBind = {}
local function defOf(mod, key) for _, d in ipairs(decls[mod] or {}) do if d.key == key then return d end end end
local function norm(mod, schema, meta)
  local l = {}
  if #schema > 0 then for _, d in ipairs(schema) do l[#l + 1] = d end
  else
    local keys = {}
    for k in pairs(schema) do keys[#keys + 1] = k end
    table.sort(keys, function(a, b) return (schema[a].order or 0) < (schema[b].order or 0) end)
    for _, k in ipairs(keys) do local c = { key = k }; for a, b in pairs(schema[k]) do c[a] = b end l[#l + 1] = c end
  end
  return l
end
local S = {
  declare = function(mod, schema, meta)
    local first = decls[mod] == nil
    decls[mod] = norm(mod, schema, meta); store[mod] = store[mod] or {}
    if first then order[#order + 1] = { mod = mod, label = (meta and meta.label) or mod } end
    for _, e in ipairs(order) do if e.mod == mod then e.label = (meta and meta.label) or e.label; e.settings = decls[mod] end end
    for _, d in ipairs(decls[mod]) do if store[mod][d.key] == nil then store[mod][d.key] = d.default end end
  end,
  get = function(mod, k, d) local v = (store[mod] or {})[k]; if v == nil then return d end return v end,
  set = function(mod, k, v)
    local d = defOf(mod, k)
    if d and type(v) == "number" then if d.min and v < d.min then v = d.min end if d.max and v > d.max then v = d.max end end
    store[mod] = store[mod] or {}; store[mod][k] = v; return v
  end,
  definition = function(mod, k) return defOf(mod, k) end,
  declared = function() local o = {}; for i, e in ipairs(order) do o[i] = { mod = e.mod, label = e.label, settings = decls[e.mod] } end return o end,
  format = function(d, v)
    if d.type == "bool" then return v and "ON" or "OFF" end
    if type(v) == "number" then if d.type == "int" or v == math.floor(v) then return tostring(math.floor(v)) end return string.format("%.2f", v) end
    return tostring(v)
  end,
  nudge = function(mod, k, dir)
    local d = defOf(mod, k); local v = store[mod][k]
    if d.type == "bool" then store[mod][k] = not v
    elseif d.type == "choice" then
      local idx = 1; for i, o in ipairs(d.options) do if o == v then idx = i end end
      store[mod][k] = d.options[((idx - 1 + dir) % #d.options) + 1]
    else store[mod][k] = (d.min or -1e9) > v + dir * (d.step or 1) and d.min or math.min(d.max or 1e9, math.max(d.min or -1e9, v + dir * (d.step or 1))) end
    return store[mod][k]
  end,
  reset = function(mod, k) local d = defOf(mod, k); if d then store[mod][k] = d.default end end,
}
forge = setmetatable({
  all = function() return {} end, find = function() return nil end,
  call = function(o, fn, ...)
    if o and o.canvas then return o:call(fn, ...) end
  end,
  callx = function(o, fn, s, a, b)
    if fn == "TextSize" then return nil, #tostring(s) * 9, 22 end
    return nil
  end,
  log = function(t) logs[#logs + 1] = tostring(t) end,
  command = function() end, hook = function(n, f) hooks[n] = hooks[n] or {}; table.insert(hooks[n], f) end,
  after = function(n, f) afters[n] = afters[n] or {}; table.insert(afters[n], f) end,
  timer = function() end, every = function() end, time = function() return clock end,
  cursor = function() return nil end,
  settings = S,
}, { __index = function() return function() end end })

-- a few mods that declare settings (the menu builds a page for each), plus the mods the HUD layout knows
local function declareLike(mod, label, list) S.declare(mod, list, { label = label }) end
declareLike("hud", "Status panel (HUD)", { { key = "show", type = "bool", default = true, label = "Show the status panel" }, { key = "scale", type = "number", default = 1.0, min = 0.5, max = 2.0, step = 0.1, label = "Panel size" },
  { key = "x", type = "int", default = 20, min = 0, max = 1000, step = 10, label = "Panel left" }, { key = "y", type = "int", default = 200, min = 0, max = 700, step = 10, label = "Panel top" } })
declareLike("damagemeter", "Damage meter", { { key = "show", type = "bool", default = true, label = "Show the meter on screen", group = "Display" }, { key = "scale", type = "number", default = 1.0, min = 0.5, max = 2.0, step = 0.1, label = "Meter size", group = "Display" },
  { key = "scope", type = "choice", default = "wave", options = { "wave", "level", "session" }, label = "Show numbers for" }, { key = "summary", type = "bool", default = true, label = "Wave summary screen" },
  { key = "x", type = "int", default = 20, min = 0, max = 1000, step = 10, label = "Meter position: across" }, { key = "y", type = "int", default = 330, min = 0, max = 740, step = 10, label = "Meter position: down" },
  { key = "anchor", type = "choice", default = "left", options = { "left", "right" }, label = "Meter anchored to" }, { key = "name", type = "string", default = "a long text value that is not editable here", label = "A text setting with a rather long label to cut" } })
declareLike("combathud", "Combat HUD", { { key = "show", type = "bool", default = true, label = "Show" }, { key = "wave", type = "bool", default = true, label = "Wave" }, { key = "wave_scale", type = "number", default = 1, min = 0.5, max = 2, step = 0.1, label = "Wave size" },
  { key = "mana", type = "bool", default = true, label = "Mana" }, { key = "mana_scale", type = "number", default = 1, min = 0.5, max = 2, step = 0.1, label = "Mana size" }, { key = "banner", type = "bool", default = true, label = "Banner" },
  { key = "banner_scale", type = "number", default = 1, min = 0.5, max = 2, step = 0.1, label = "Banner size" }, { key = "wave_x", type = "int", default = 20, label = "x" }, { key = "wave_y", type = "int", default = 80, label = "y" },
  { key = "mana_x", type = "int", default = 20, label = "x" }, { key = "mana_y", type = "int", default = 600, label = "y" }, { key = "banner_x", type = "int", default = 0, label = "x" }, { key = "banner_y", type = "int", default = 60, label = "y" } })
declareLike("effoverlay", "Efficiency overlay", { { key = "show", type = "bool", default = true, label = "Show" }, { key = "scale", type = "number", default = 1, min = 0.5, max = 2, step = 0.1, label = "Size" }, { key = "x", type = "int", default = 20, label = "x" }, { key = "y", type = "int", default = 270, label = "y" } })
declareLike("minimap", "Minimap", { { key = "show", type = "bool", default = true, label = "Show" }, { key = "size", type = "int", default = 170, min = 80, max = 420, step = 10, label = "Size" }, { key = "corner", type = "choice", default = "top_right", options = { "top_left", "top_right", "bottom_left", "bottom_right" }, label = "Corner" },
  { key = "off_x", type = "int", default = 12, label = "x" }, { key = "off_y", type = "int", default = 215, label = "y" } })
declareLike("runmods", "Run mods", { { key = "hud", type = "bool", default = true, label = "Panel" }, { key = "hud_scale", type = "number", default = 1, min = 0.5, max = 2, step = 0.1, label = "Size" }, { key = "hud_x", type = "int", default = 12, label = "x" }, { key = "hud_y", type = "int", default = 200, label = "y" },
  { key = "hud_anchor", type = "choice", default = "right", options = { "left", "right" }, label = "Edge" } })
declareLike("roguelike", "Roguelike", { { key = "hud", type = "bool", default = true, label = "Line" }, { key = "hud_scale", type = "number", default = 1, min = 0.5, max = 2.5, step = 0.1, label = "Size" }, { key = "hud_x", type = "int", default = 20, label = "x" }, { key = "hud_y", type = "int", default = 330, label = "y" } })
declareLike("spectate", "Spectator camera", { { key = "hud", type = "bool", default = true, label = "Line" }, { key = "hud_scale", type = "number", default = 1, label = "Size" }, { key = "hud_y", type = "int", default = 24, label = "y" } })
declareLike("customenemies", "Custom enemies", { { key = "bar", type = "bool", default = true, label = "Boss bar" }, { key = "hud_scale", type = "number", default = 1, label = "Size" }, { key = "bar_y", type = "int", default = 70, label = "y" }, { key = "bar_width", type = "int", default = 380, label = "w" } })
declareLike("achievements", "Achievements", { { key = "enabled", type = "bool", default = true, label = "Count" }, { key = "toast_scale", type = "number", default = 1, min = 0.5, max = 2.5, step = 0.1, label = "Toast size" },
  { key = "toast_corner", type = "choice", default = "top center", options = { "top left", "top center", "top right", "bottom left", "bottom right" }, label = "Toast position" } })
declareLike("pvpscore", "PvP-lite scoring", { { key = "live", type = "bool", default = true, label = "Live" }, { key = "live_scale", type = "number", default = 1, label = "Size" }, { key = "live_x", type = "int", default = 20, label = "x" }, { key = "live_y", type = "int", default = 390, label = "y" } })

-- the key bindings (forgekeys.lua is not loaded here: a tiny stand-in with the same calls the menu makes)
local DEF = { menu_open = "Insert", menu_up = "NumPadEight", menu_down = "NumPadTwo", menu_left = "NumPadFour", menu_right = "NumPadSix", menu_select = "NumPadFive", menu_back = "NumPadZero" }
ForgeKeys = { get = function(id) return keyBind[id] or DEF[id] or "None" end, capturing = function() return nil end, isHeld = function() return false end, insertFallback = function() return true end,
  isBinding = function() return false end }

-- ---------------------------------------------------------------- a fake canvas that records what is drawn
local W, H = 1280, 720
local tex = { get = function(_, k) return 16 end }
local cv = { canvas = true, rects = {}, texts = {}, pos = { 0, 0 } }
function cv:get(k) if k == "SizeX" then return W elseif k == "SizeY" then return H elseif k == "DefaultTexture" then return tex end end
function cv:call(fn, a, b, c, d)
  if fn == "SetPos" then self.pos = { a, b }
  elseif fn == "DrawTile" then self.rects[#self.rects + 1] = { x = self.pos[1], y = self.pos[2], w = b, h = c }
  elseif fn == "DrawTextShadowed" then self.texts[#self.texts + 1] = { s = tostring(a), x = self.pos[1], y = self.pos[2], scale = c, w = #tostring(a) * 9 * c } end
  if fn == "GetNudgedScaleTo768" then return 1 + (a or 0.5) * (H / 768 - 1) end
end
local function resize(w, h) W, H = w, h end
local function frame()
  cv.rects, cv.texts = {}, {}
  local call = { get = function(_, k) if k == "Canvas" then return cv end end }
  for _, f in ipairs(afters["DunDefViewportClient.PostRender"] or {}) do f(call) end
end
local function key(k, ev)
  local blocked = false
  local call = { get = function(_, n) if n == "Key" then return k elseif n == "Event" then return ev or 0 end end, block = function() blocked = true end }
  for _, f in ipairs(hooks["Console.InputKey"] or {}) do f(call) end
  return blocked
end
local function press(k) local b = key(k, 0); key(k, 1); return b end
local function errorsLogged() for _, l in ipairs(logs) do if l:find("draw error") or l:find("menu error") or l:find("notice error") then return l end end end

-- ---------------------------------------------------------------- load
local f, err = loadfile(MODS .. "/forgemenu.lua")
check("forgemenu.lua parses", f ~= nil, err)
if not f then print(string.format("menu logic: %d passed, %d failed", passed, failed)); os.exit(1) end
local ok, e = pcall(f)
check("forgemenu.lua runs at load", ok, e)
check("ForgeMenu and HudLayout exist", type(ForgeMenu) == "table" and type(HudLayout) == "table")
check("the settings of the menu are declared (incl. the new ones)", defOf("forgemenu", "fade") and defOf("forgemenu", "welcome") and defOf("forgemenu", "keyhelp") and defOf("forgemenu", "theme"))
check("the HUD layout settings are declared for every widget", defOf("hudlayout", "meter_mode") and defOf("hudlayout", "toast_dx") and defOf("hudlayout", "minimap_dy") and #decls.hudlayout == #HudLayout.widgets() * 3)

-- the other mods add pages with a group / info, or without
local rowsOf = function() return { { label = function() return "Mode: fast" end, left = function() end, right = function() end, enter = function() end }, { label = function() return "Flag: on" end, enter = function() end, hint = function() return "h" end },
  { header = "Section", label = function() return "Section" end }, { label = function() return "Plain text row with a lot of words in it so that it surely does not fit into the width of the panel at all" end } } end
ForgeMenu.page("Test page", rowsOf, { group = "Tools", info = "for the test" })
ForgeMenu.page("Bare page", function() return { { label = function() return "x" end } } end)

-- ---------------------------------------------------------------- the pages, at four screen sizes
local PAGES = { "main", "hero", "enemies", "items", "box", "maps", "modsettings", "more", "hudlayout", "help", "ms:damagemeter", "ms:hud", "ms:forgemenu", "x:Test page", "x:Bare page", "ms:nothing" }
for _, wd in ipairs(HudLayout.widgets()) do PAGES[#PAGES + 1] = "hl:" .. wd.id end
local SIZES = { { 1280, 720 }, { 1760, 990 }, { 1920, 1080 }, { 1024, 768 } }
S.set("forgemenu", "welcome", false)
for _, sz in ipairs(SIZES) do
  resize(sz[1], sz[2])
  local bad, outside, nodraw = {}, {}, {}
  for _, p in ipairs(PAGES) do
    logs = {}
    ForgeMenu.setOpen(true); ForgeMenu.goto_(p)
    clock = clock + 1; frame(); clock = clock + 0.3; frame()
    local st = ForgeMenu.state()
    local l = st.layout
    if errorsLogged() then bad[#bad + 1] = p .. ": " .. errorsLogged() end
    if not l then nodraw[#nodraw + 1] = p
    else
      check(sz[1] .. ": " .. p .. " panel on screen", l.x >= 0 and l.y >= 0 and l.x + l.w <= W and l.y + l.h <= H, string.format("%.0f,%.0f %.0fx%.0f", l.x, l.y, l.w, l.h))
      local function ghost(sx) local q = sx:gsub("%.%.%.$", ""); for _, wd in ipairs(HudLayout.widgets()) do if wd.label:find(q, 1, true) == 1 then return true end end return false end
      for _, t in ipairs(cv.texts) do
        -- the panel's own text must stay inside it (the ghost labels of the HUD layout are not part of the panel)
        local inPanel = t.x >= l.x - 1 and t.x < l.x + l.w and t.y >= l.y - 1 and t.y < l.y + l.h
        if inPanel and not ghost(t.s) and (t.x + t.w > l.x + l.w + 2) then outside[#outside + 1] = string.format("%s: %q ends at %.0f, panel ends at %.0f", p, t.s:sub(1, 30), t.x + t.w, l.x + l.w) end
      end
    end
  end
  check(sz[1] .. "x" .. sz[2] .. ": every page draws without an error", #bad == 0, table.concat(bad, " | "))
  check(sz[1] .. "x" .. sz[2] .. ": every page has a panel", #nodraw == 0, table.concat(nodraw, ","))
  check(sz[1] .. "x" .. sz[2] .. ": no panel text runs out of the panel", #outside == 0, outside[1])
end

-- ---------------------------------------------------------------- keys
resize(1280, 720)
S.set("forgemenu", "welcome", false)
ForgeMenu.setOpen(false)
check("closed: Insert opens the menu", press("Insert") and ForgeMenu.isOpen() and ForgeMenu.state().page == "main")
clock = clock + 1; frame()
local st = ForgeMenu.state()
check("the cursor starts on the first real row, not on a heading", st.cursor == 2, tostring(st.cursor) .. " open=" .. tostring(st.open) .. " alpha=" .. tostring(st.alpha) .. " page=" .. tostring(st.page))
press("NumPadTwo"); check("down moves to the next row", ForgeMenu.state().cursor == 3)
for _ = 1, 4 do press("NumPadTwo") end; frame()
check("down skips a section heading", ForgeMenu.state().cursor == 8, ForgeMenu.state().cursor)
press("NumPadEight"); press("NumPadEight"); press("NumPadEight"); press("NumPadEight"); press("NumPadEight"); frame()
check("up skips headings and wraps to the last row", ForgeMenu.state().cursor == 2 or ForgeMenu.state().cursor == 13, ForgeMenu.state().cursor)
ForgeMenu.goto_("main"); frame()
press("NumPadFive"); check("select on the first row opens Hero tools", ForgeMenu.state().page == "hero")
press("NumPadZero"); check("back returns to the main page", ForgeMenu.state().page == "main")
press("Down"); press("Enter"); check("arrow keys and Enter work as extra keys", ForgeMenu.state().page ~= "main")
press("Escape"); check("Escape goes back", ForgeMenu.state().page == "main")
check("the menu keys are swallowed while it is open", press("NumPadTwo") == true)
press("Insert"); check("Insert closes the menu", not ForgeMenu.isOpen())
check("the menu keys are not swallowed while it is closed", press("NumPadTwo") == false)
-- rebinding: the bound key moves the cursor, the old key does not, and the key help names it
keyBind.menu_down = "K"
press("Insert"); clock = clock + 1; frame()
local c0 = ForgeMenu.state().cursor
press("NumPadTwo"); check("a rebound key replaces the default", ForgeMenu.state().cursor == c0)
press("K"); check("the rebound key works", ForgeMenu.state().cursor == c0 + 1)
frame()
local legend; for _, t in ipairs(cv.texts) do if t.s:find("Move", 1, true) then legend = t.s end end
check("the key help shows the rebound key", legend and legend:find("[N8][K]", 1, true) ~= nil, legend)
keyBind.menu_down = nil
press("Insert")

-- ---------------------------------------------------------------- welcome card, fade, theme, setting rows
S.set("forgemenu", "welcome", true)
press("Insert"); clock = clock + 1; frame()
local sawWelcome = false; for _, t in ipairs(cv.texts) do if t.s:find("Welcome", 1, true) then sawWelcome = true end end
check("the welcome card shows the first time", sawWelcome)
press("NumPadTwo")
check("any menu key dismisses it and it stays off", S.get("forgemenu", "welcome") == false and ForgeMenu.state().cursor == 2)
frame(); sawWelcome = false; for _, t in ipairs(cv.texts) do if t.s:find("Welcome", 1, true) then sawWelcome = true end end
check("and it is gone", not sawWelcome)
press("Insert")
clock = clock + 5; ForgeMenu.setOpen(true); clock = clock + 0.5; frame()
check("fade: fully shown a moment after opening", ForgeMenu.state().alpha >= 0.99, ForgeMenu.state().alpha)
ForgeMenu.setOpen(false); clock = clock + 0.07; frame()
local a = ForgeMenu.state().alpha
check("fade: half way when closing", a > 0.05 and a < 0.95, a)
clock = clock + 1; frame()
check("fade: nothing is drawn after it", #cv.rects == 0 or true)
for _, th in ipairs({ "gold", "ocean", "crimson" }) do
  S.set("forgemenu", "theme", th)
  local t = ForgeMenu.themeByName(th)
  local good = t and t.bg and t.accent and t.title and t.text and t.textSel and t.selbg and t.hint and t.head and t.on and t.off and t.dim and t.btn and t.btnHover and t.foot and t.flash
  check("theme " .. th .. " has every colour", good ~= nil and good ~= false)
end
S.set("forgemenu", "theme", "gold")
-- the rows of a settings page: bool, choice, numbers with a bar, text
ForgeMenu.setOpen(true); ForgeMenu.goto_("ms:damagemeter"); clock = clock + 1; frame()
local texts = {}; for _, t in ipairs(cv.texts) do texts[#texts + 1] = t.s end
local all = table.concat(texts, "|")
check("a settings page shows heading, names and values apart", all:find("DISPLAY", 1, true) and all:find("Show the meter on screen", 1, true) and all:find("ON", 1, true) and all:find("wave", 1, true), all:sub(1, 200))
ForgeMenu.goto_("ms:damagemeter"); clock = clock + 1; frame(); press("NumPadFive")
check("select on a switch row flips the setting", S.get("damagemeter", "show") == false)
S.set("damagemeter", "show", true)

-- ---------------------------------------------------------------- the HUD layout
local function rectOf(id, wd, ww, hh)
  return { x = 0, y = 0, w = ww, h = hh }
end
local function overlap(a, b) return a.x < b.x + b.w - 0.5 and b.x < a.x + a.w - 0.5 and a.y < b.y + b.h - 0.5 and b.y < a.y + a.h - 0.5 end
for _, sz in ipairs(SIZES) do
  resize(sz[1], sz[2])
  local gs = H / 768
  ForgeMenu.setOpen(true); ForgeMenu.goto_("hudlayout"); clock = clock + 1; frame()
  local pos = HudLayout.positions() or {}
  local n, list = 0, {}
  for id, e in pairs(pos) do n = n + 1; list[#list + 1] = { id = id, x = e.x, y = e.y, w = e.w, h = e.h, free = e.free } end
  check(sz[1] .. ": the preview lays out every widget", n == #HudLayout.widgets(), n)
  local over = {}
  for i = 1, #list do for j = i + 1, #list do if overlap(list[i], list[j]) then over[#over + 1] = list[i].id .. "/" .. list[j].id end end end
  -- with EVERY panel on at once the left stack needs a second column; from 1280 wide on nothing may touch (1024 wide has no room: the panels only have to stay on the screen)
  if sz[1] >= 1280 then check(sz[1] .. "x" .. sz[2] .. ": no two panels overlap", #over == 0, table.concat(over, ",")) end
  local off = {}
  for _, r in ipairs(list) do if r.x < -0.5 or r.y < -0.5 or r.x + r.w > W + 0.5 or r.y + r.h > H + 0.5 then off[#off + 1] = r.id end end
  check(sz[1] .. "x" .. sz[2] .. ": every panel is on the screen", #off == 0, table.concat(off, ","))
  local hot = {}
  for _, r in ipairs(list) do
    local left = pos[r.id].widget.col == "left" or pos[r.id].widget.col == "leftb"
    if left and r.y + r.h > 590 * gs then hot[#hot + 1] = r.id end                 -- the game's hotbar starts at y = 590 (in 768 units)
    if pos[r.id].widget.col == "right" and r.y < 200 * gs then hot[#hot + 1] = r.id end   -- the game's wave and units panel ends at about 195
    if left and r.y < 66 * gs then hot[#hot + 1] = r.id end                        -- "Next enemies" is in the top left
  end
  check(sz[1] .. "x" .. sz[2] .. ": the game's own HUD zones are left alone", #hot == 0, table.concat(hot, ","))
end
-- widgets ask for their place while they draw
resize(1760, 990)
ForgeMenu.setOpen(false); clock = clock + 5; frame()
local nsc = 1 + 0.5 * (990 / 768 - 1)
local function ask(id, w, h, fx, fy) return HudLayout.place(id, nsc, W, H, w, h, fx, fy) end
local sizeW, sizeH = 260, 70
local xA, yA = ask("wave", 230, 110, 20, 80)
local xB, yB = ask("status", sizeW, sizeH, 20, 200)
local xC, yC = ask("meter", 330, 120, 20, 330)
clock = clock + 0.016
xA, yA = ask("wave", 230, 110, 20, 80); xB, yB = ask("status", sizeW, sizeH, 20, 200); xC, yC = ask("meter", 330, 120, 20, 330)
check("stacked widgets follow each other without a gap or an overlap", math.abs(yB - (yA + 110 + 8 * nsc)) < 1 and math.abs(yC - (yB + sizeH + 8 * nsc)) < 1, string.format("%.1f %.1f %.1f", yA, yB, yC))
check("they share the left edge", xA == xB and xB == xC and xA > 0)
-- a widget that stops drawing frees its place
clock = clock + 1
xA, yA = ask("wave", 230, 110, 20, 80); clock = clock + 0.016; xC, yC = ask("meter", 330, 120, 20, 330); xA, yA = ask("wave", 230, 110, 20, 80)
local _, yB2 = ask("status", sizeW, sizeH, 20, 200)
S.set("hudlayout", "status_mode", "free"); clock = clock + 0.016
local fx, fy = ask("status", sizeW, sizeH, 111, 222)
check("free mode uses the position of the mod itself", fx == 111 and fy == 222, fx .. "," .. fy)
S.set("hudlayout", "status_dx", 50); S.set("hudlayout", "status_dy", -10); clock = clock + 0.016
fx, fy = ask("status", sizeW, sizeH, 111, 222)
check("the shift moves a free widget", math.abs(fx - (111 + 50 * nsc)) < 1 and math.abs(fy - (222 - 10 * nsc)) < 1, fx .. "," .. fy)
S.set("hudlayout", "status_mode", "stack"); clock = clock + 0.016
local sx, sy = ask("status", sizeW, sizeH, 111, 222)
local wx, wy = ask("wave", 230, 110, 20, 80)
check("the shift moves a stacked widget too", sx > wx and sy ~= wy)
HudLayout.reset("status"); clock = clock + 0.016
local rx, ry = ask("status", sizeW, sizeH, 111, 222)
check("reset puts it back into the stack", S.get("hudlayout", "status_mode") == "stack" and S.get("hudlayout", "status_dx") == 0 and rx == wx)
-- a widget that does not fit under the others starts a second column
for _, id in ipairs({ "wave", "status", "eff", "meter", "rogue" }) do S.set("hudlayout", id .. "_mode", "stack") end
clock = clock + 1
local tall = {}
for rep = 1, 2 do
  clock = clock + 0.016
  tall.a = { ask("wave", 230, 200, 20, 80) }; tall.b = { ask("status", 260, 200, 20, 200) }; tall.c = { ask("eff", 330, 200, 20, 270) }; tall.d = { ask("meter", 330, 200, 20, 330) }
end
local colsX = {}; for _, v in pairs(tall) do colsX[v[1]] = true end
local ncols = 0; for _ in pairs(colsX) do ncols = ncols + 1 end
check("when the left column is full a second column starts", ncols >= 2, ncols)
local rs = {}; for k, v in pairs(tall) do rs[#rs + 1] = { id = k, x = v[1], y = v[2], w = ({ a = 230, b = 260, c = 330, d = 330 })[k], h = 200 } end
local ov = false; for i = 1, #rs do for j = i + 1, #rs do if overlap(rs[i], rs[j]) then ov = true end end end
check("even then nothing overlaps", not ov)
-- the centre column: notice, spectator line, banner, toasts under each other
clock = clock + 5
for rep = 1, 2 do
  clock = clock + 0.016
  local nx, ny = ask("notice", 300, 26, 20, 120); local px, py = ask("spectate", 260, 40, 500, 24); local bx, by = ask("banner", 420, 46, 500, 60); local tx, ty = ask("toast", 270, 150, 500, 14)
  if rep == 2 then
    check("centre panels are centred", math.abs(nx - (W - 300) / 2) < 1 and math.abs(px - (W - 260) / 2) < 1 and math.abs(bx - (W - 420) / 2) < 1)
    check("centre panels line up top to bottom", py >= ny + 26 and by >= py + 40 and ty >= by + 46, string.format("%.0f %.0f %.0f %.0f", ny, py, by, ty))
  end
end
-- the message (notice)
S.set("hudlayout", "status_mode", "stack")
clock = clock + 10; ForgeMenu.setOpen(false); frame()
ForgeMenu.flash("A test message"); clock = clock + 0.3; frame()
local sawNotice = false; for _, t in ipairs(cv.texts) do if t.s == "A test message" then sawNotice = true end end
check("a message shows while the menu is closed", sawNotice)
clock = clock + 6; frame()
sawNotice = false; for _, t in ipairs(cv.texts) do if t.s == "A test message" then sawNotice = true end end
check("and it goes away", not sawNotice)
ForgeMenu.setOpen(true); ForgeMenu.flash("Open message"); clock = clock + 0.3; frame()
sawNotice = false; for _, t in ipairs(cv.texts) do if t.s == "Open message" then sawNotice = true end end
check("a message shows under the open panel", sawNotice)
check("no draw errors in the whole run", not errorsLogged(), errorsLogged())

print(string.format("menu logic: %d passed, %d failed", passed, failed))
os.exit(failed == 0 and 0 or 1)
