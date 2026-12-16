-- Colour vision palettes: deuteranopia, protanopia, tritanopia and high contrast, applied to the Forge menu themes and offered to the HUD mods
-- through a small registry, ForgeTheme.   Tested in the game (see docs/accessibility.md and docs/feature-matrix.md).
--   Console: colorblind [off|deuteranopia|protanopia|tritanopia|"high contrast"|next|preview|status|test]
--   Forge menu: "Colour vision"  (palette, preview card with the colours as text labels and as a person with that colour vision would see them)
-- How it works: ForgeMenu.theme() hands out the real theme tables of forgemenu.lua and every HUD mod reads its colours from them each frame.
-- This mod writes the palette into those tables (the original values are kept and put back when the palette is "off" or the mod is switched off).
-- A HUD mod that wants colour-blind safe good / bad / warning colours of its own asks the registry:
--   ForgeTheme.color("good")            -> { r, g, b } 0-255, the colour for "good" in the active palette (the default green when no palette is on)
--   ForgeTheme.color("bad", fallback)   roles: good bad warn info (more can be registered)
--   ForgeTheme.active()  ForgeTheme.palettes()  ForgeTheme.set(name)  ForgeTheme.onChange(fn)  ForgeTheme.register(name, def)
--   ForgeTheme.simulate(rgb, "deut"|"prot"|"trit")  what a person with that colour vision sees (Machado et al. 2009, severity 1)
--   ForgeTheme.contrast(a, b) WCAG contrast ratio, ForgeTheme.distance(a, b) CIE76 colour difference (about 25 or more = clearly different)
-- Cost: nothing per frame while the preview is off; the preview card draws about 40 canvas calls for at most "preview_seconds" seconds.
local S = forge.settings
local MOD = "colorblind"
local floor, max, min, abs, sqrt = math.floor, math.max, math.min, math.abs, math.sqrt
local WHITE = { r = 1, g = 1, b = 1, a = 1 }

S.declare(MOD, {
  palette = { type = "choice", default = "off", options = { "off", "deuteranopia", "protanopia", "tritanopia", "high contrast" }, label = "Colour palette", order = 1,
    desc = "off = the normal themes. deuteranopia / protanopia (red-green) and tritanopia (blue-yellow) swap the good / bad colours for pairs that stay apart; high contrast = black, white and strong colours" },
  tags = { type = "bool", default = true, label = "Show words next to colours", order = 2, desc = "Preview card: every colour sample also says what it means, so colour is never the only signal" },
  preview = { type = "bool", default = false, label = "Preview card", order = 3, desc = "Shows the palette on the screen (it hides itself after the preview time)" },
  preview_seconds = { type = "int", default = 30, min = 5, max = 120, step = 5, label = "Preview time (seconds)", order = 4, desc = "The preview card switches itself off after this long" },
  simulate = { type = "bool", default = true, label = "Preview: also show how it looks to the chosen type", order = 5, desc = "A second row with the colours as a person with that colour vision sees them (normal colour vision users: what you cannot tell apart there, they cannot either)" },
  preview_scale = { type = "number", default = 1.0, min = 0.6, max = 2.0, step = 0.1, label = "Preview size", order = 6, desc = "Size of the preview card" },
}, { label = "Colour vision" })
local function opt(k) return S.get(MOD, k) end

-- ------------------------------------------------------------------ colour maths
local MATRIX = {   -- linear-light RGB, severity 1.0 (Machado, Oliveira, Fernandes 2009)
  prot = { { 0.152286, 1.052583, -0.204868 }, { 0.114503, 0.786281, 0.099216 }, { -0.003882, -0.048116, 1.051998 } },
  deut = { { 0.367322, 0.860646, -0.227968 }, { 0.280085, 0.672501, 0.047413 }, { -0.011820, 0.042940, 0.968881 } },
  trit = { { 1.255528, -0.076749, -0.178779 }, { -0.078411, 0.930809, 0.147602 }, { 0.004733, 0.691367, 0.303900 } },
}
local function lin(c) c = c / 255; if c <= 0.04045 then return c / 12.92 end return ((c + 0.055) / 1.055) ^ 2.4 end
local function enc(l) if l <= 0.0031308 then l = l * 12.92 else l = 1.055 * l ^ (1 / 2.4) - 0.055 end return max(0, min(255, l * 255 + 0.5)) end
local function simulate(c, kind)
  local m = kind and MATRIX[kind]
  if not m then return { c[1], c[2], c[3] } end
  local r, g, b = lin(c[1]), lin(c[2]), lin(c[3])
  return { enc(m[1][1] * r + m[1][2] * g + m[1][3] * b), enc(m[2][1] * r + m[2][2] * g + m[2][3] * b), enc(m[3][1] * r + m[3][2] * g + m[3][3] * b) }
end
local function luminance(c) return 0.2126 * lin(c[1]) + 0.7152 * lin(c[2]) + 0.0722 * lin(c[3]) end
local function contrast(a, b)
  local la, lb = luminance(a), luminance(b)
  if la < lb then la, lb = lb, la end
  return (la + 0.05) / (lb + 0.05)
end
local function lab(c)
  local r, g, b = lin(c[1]), lin(c[2]), lin(c[3])
  local X, Y, Z = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, 0.2126 * r + 0.7152 * g + 0.0722 * b, (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883
  local function f(t) if t > 0.008856 then return t ^ (1 / 3) end return 7.787 * t + 16 / 116 end
  return 116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))
end
local function distance(a, b)
  local l1, a1, b1 = lab(a); local l2, a2, b2 = lab(b)
  return sqrt((l1 - l2) ^ 2 + (a1 - a2) ^ 2 + (b1 - b2) ^ 2)
end

-- ------------------------------------------------------------------ palettes
-- roles: the meaning colours; theme: keys written into every menu theme (and that HUD mods read through ForgeMenu.theme()).
local NORMAL = { good = { 120, 220, 130 }, bad = { 240, 110, 100 }, warn = { 255, 210, 90 }, info = { 130, 200, 255 } }
local PALETTES = {
  off = { label = "Normal", roles = NORMAL },
  deuteranopia = { label = "Deuteranopia (green-blind)", sim = "deut",
    roles = { good = { 86, 180, 233 }, bad = { 213, 94, 0 }, warn = { 240, 228, 66 }, info = { 255, 255, 255 } },
    theme = { on = { 0, 100, 160 }, closeHover = { 213, 94, 0 } } },
  protanopia = { label = "Protanopia (red-blind)", sim = "prot",
    roles = { good = { 86, 180, 233 }, bad = { 240, 130, 20 }, warn = { 240, 228, 66 }, info = { 255, 255, 255 } },
    theme = { on = { 0, 100, 160 }, closeHover = { 240, 130, 20 } } },
  tritanopia = { label = "Tritanopia (blue-blind)", sim = "trit",
    roles = { good = { 0, 170, 120 }, bad = { 230, 60, 60 }, warn = { 255, 255, 255 }, info = { 160, 120, 255 } },
    theme = { on = { 0, 130, 95 }, closeHover = { 230, 60, 60 } } },
  ["high contrast"] = { label = "High contrast",
    roles = { good = { 0, 255, 255 }, bad = { 255, 90, 255 }, warn = { 255, 255, 0 }, info = { 255, 255, 255 } },
    theme = { bg = { 0, 0, 0 }, accent = { 255, 255, 0 }, title = { 255, 255, 255 }, text = { 255, 255, 255 }, textSel = { 255, 255, 255 }, selbg = { 0, 60, 200 },
      btn = { 0, 0, 120 }, btnHover = { 0, 60, 200 }, back = { 0, 0, 120 }, backHover = { 0, 60, 200 }, close = { 120, 0, 0 }, closeHover = { 200, 0, 0 },
      btnText = { 255, 255, 255 }, hint = { 255, 255, 255 }, foot = { 230, 230, 230 }, flash = { 255, 255, 0 }, track = { 70, 70, 70 }, ptr = { 255, 255, 0 },
      head = { 40, 40, 40 }, on = { 0, 140, 0 }, off = { 70, 70, 70 }, dim = { 210, 210, 210 } } },
}
local ORDER = { "off", "deuteranopia", "protanopia", "tritanopia", "high contrast" }
local ROLE_ORDER = { "good", "bad", "warn", "info" }
local ROLE_WORD = { good = "GOOD (health, ok)", bad = "BAD (danger, damage)", warn = "WARNING (careful)", info = "INFO (neutral)" }
local THEME_NAMES = { "gold", "ocean", "crimson" }

ForgeTheme = ForgeTheme or {}
local listeners = {}
local active = "off"
local previewUntil = nil   -- forge.time() when the preview card hides itself
local saved = {}            -- theme name -> { key -> original value or false (absent) } for the keys this mod wrote
local appliedTo = {}        -- theme name -> the table written to

local function copy(c) return { c[1], c[2], c[3] } end
local function valid(c) return type(c) == "table" and type(c[1]) == "number" and type(c[2]) == "number" and type(c[3]) == "number" end

function ForgeTheme.palettes() local l = {}; for i, n in ipairs(ORDER) do l[i] = n end return l end
function ForgeTheme.active() return active end
function ForgeTheme.label(name) local p = PALETTES[name or active]; return p and p.label or tostring(name) end
function ForgeTheme.color(role, fallback)
  local p = PALETTES[active] or PALETTES.off
  local c = p.roles[role] or NORMAL[role] or fallback
  return c and copy(c) or nil
end
function ForgeTheme.roles(name) local p = PALETTES[name or active]; local o = {}; if p then for k, v in pairs(p.roles) do o[k] = copy(v) end end return o end
function ForgeTheme.simulate(c, kind) return simulate(c, kind) end
function ForgeTheme.contrast(a, b) return contrast(a, b) end
function ForgeTheme.distance(a, b) return distance(a, b) end
function ForgeTheme.sim(name) local p = PALETTES[name or active]; return p and p.sim or nil end
function ForgeTheme.onChange(fn) if type(fn) == "function" then listeners[#listeners + 1] = fn end end
-- another mod's palette: ForgeTheme.register("sepia", { label = "Sepia", sim = nil, roles = { good = {..}, bad = {..} }, theme = { text = {..} } })
-- it joins the list (ForgeTheme.palettes()) and the "colorblind next" cycle; the "palette" setting only knows the built-in names, so use ForgeTheme.set("sepia") for it
function ForgeTheme.register(name, def)
  if type(name) ~= "string" or not name:match("^[%w _%-]+$") or type(def) ~= "table" or type(def.roles) ~= "table" then return false end
  if PALETTES[name] and not (PALETTES[name].custom) then return false end   -- the built-in ones cannot be replaced
  local roles = {}
  for k, v in pairs(NORMAL) do roles[k] = copy(v) end
  for k, v in pairs(def.roles) do if valid(v) then roles[k] = copy(v) end end
  local th = {}
  for k, v in pairs(def.theme or {}) do if valid(v) then th[k] = copy(v) end end
  if not PALETTES[name] then ORDER[#ORDER + 1] = name end
  PALETTES[name] = { label = def.label or name, sim = def.sim, roles = roles, theme = th, custom = true }
  return true
end

-- the real theme tables of the Forge menu (nil until forgemenu.lua has loaded: it comes after this file in the load order)
local function themeTable(name)
  if not (ForgeMenu and ForgeMenu.themeByName) then return nil end
  local ok, t = pcall(ForgeMenu.themeByName, name)
  return ok and type(t) == "table" and t or nil
end

local function restore()
  for name, keys in pairs(saved) do
    local t = appliedTo[name] or themeTable(name)
    if t then for k, v in pairs(keys) do if v == false then t[k] = nil else t[k] = v end end end
  end
  saved, appliedTo = {}, {}
end

local function write(name, key, value)
  local t = themeTable(name); if not t then return end
  local s = saved[name]; if not s then s = {}; saved[name] = s end
  if s[key] == nil then local old = t[key]; if old == nil then s[key] = false else s[key] = old end end   -- the first value seen is the original (false = the key was absent)
  appliedTo[name] = t
  t[key] = copy(value)
end

local function apply()
  restore()
  local p = PALETTES[active]
  if not p or active == "off" then return true end
  local any = false
  for _, tn in ipairs(THEME_NAMES) do
    if themeTable(tn) then
      any = true
      for k, v in pairs(p.theme or {}) do write(tn, k, v) end
      for r, c in pairs(p.roles) do   -- the meaning colours also go into the theme under the keys HUD mods use
        if r == "good" or r == "bad" or r == "warn" or r == "info" then write(tn, r, c) end
      end
    end
  end
  return any
end

local function fireChange()
  for _, fn in ipairs(listeners) do local ok, err = pcall(fn, active); if not ok then forge.log("colorblind: a listener failed: " .. tostring(err)) end end
end

function ForgeTheme.set(name)
  name = tostring(name or "off"):lower()
  if not PALETTES[name] then return false, "unknown palette" end
  active = name
  if S.definition(MOD, "palette") and S.get(MOD, "palette") ~= name then
    local d = S.definition(MOD, "palette")
    for _, o in ipairs(d.options) do if o == name then pcall(S.set, MOD, "palette", name) end end   -- (a custom palette is not a stored option)
  end
  apply()
  fireChange()
  return true
end

-- the menu may load after this file: try again until forgemenu.lua is there (4 tries, then only a setting change tries)
local tries = 0
local function ensure()
  tries = tries + 1
  if active == "off" then return end
  if not apply() and tries < 8 then forge.timer(1, ensure) end
end
active = opt("palette")
if not PALETTES[active] then active = "off" end
forge.timer(0.5, ensure)
if opt("preview") then pcall(S.set, MOD, "preview", false) end   -- the card never survives a restart or a mod reload (the switch would say ON with nothing shown)
forge.settings.onchange(MOD, function(key, new)
  if key == "palette" then
    if active ~= new then active = new; apply(); fireChange() end
  elseif key == "preview" then
    previewUntil = new and (forge.time() + opt("preview_seconds")) or nil
  end
end)

-- ------------------------------------------------------------------ preview card
local function stock() return (ForgeMenu and ForgeMenu.theme and ForgeMenu.theme()) or { bg = { 12, 10, 8 }, accent = { 230, 190, 90 }, title = { 245, 205, 100 }, textSel = { 255, 240, 190 }, text = { 215, 205, 170 } } end
local function setc(cv, c, a) forge.call(cv, "SetDrawColor", floor(c[1]), floor(c[2]), floor(c[3]), a or 255) end
local function rect(cv, tex, x, y, w, h, c, a)
  setc(cv, c, a); forge.call(cv, "SetPos", x, y); forge.call(cv, "DrawTile", tex, w, h, 0, 0, tex:get("SizeX"), tex:get("SizeY"))
end
local function text(cv, s, x, y, scale, c) setc(cv, c, 255); forge.call(cv, "SetPos", x, y); forge.call(cv, "DrawTextShadowed", s, false, scale, scale, false, false, WHITE, -1, -1, -1, -1) end

local lastDraw = { calls = 0 }
forge.after("DunDefViewportClient.PostRender", function(call)
  if not previewUntil then return end
  if forge.time() > previewUntil then previewUntil = nil; pcall(S.set, MOD, "preview", false); return end
  local cv = call:get("Canvas"); if not cv then return end
  local tex = cv:get("DefaultTexture"); if not tex then return end
  local nsc = forge.call(cv, "GetNudgedScaleTo768", 0.5) or 1
  local sc = nsc * opt("preview_scale")
  local T = stock()
  local cw, ch = cv:get("SizeX") or 1024, cv:get("SizeY") or 768
  local p = PALETTES[active] or PALETTES.off
  local showSim = opt("simulate") and p.sim
  local rows = showSim and 2 or 1
  local bw, bh = 400 * sc, (44 + rows * 62 + 18) * sc
  local x0, y0 = (cw - bw) / 2, ch * 0.12
  -- the Forge menu is drawn over the card when it is open: move the card beside the panel when there is room
  local st = ForgeMenu and ForgeMenu.isOpen and ForgeMenu.isOpen() and ForgeMenu.state and ForgeMenu.state()
  local l = st and st.layout
  if l and x0 < l.x + l.w and x0 + bw > l.x then
    if l.x + l.w + 10 * sc + bw <= cw then x0 = l.x + l.w + 10 * sc elseif l.x - 10 * sc - bw >= 0 then x0 = l.x - 10 * sc - bw end
  end
  rect(cv, tex, x0, y0, bw, bh, T.bg or { 12, 10, 8 }, 235)
  rect(cv, tex, x0, y0, bw, 2 * sc, T.accent or { 230, 190, 90 }, 255)
  text(cv, "Colour vision: " .. p.label, x0 + 10 * sc, y0 + 8 * sc, sc * 0.85, T.title or { 255, 255, 255 })
  local n = 0
  local function row(y, title, kind)
    text(cv, title, x0 + 10 * sc, y, sc * 0.6, T.text or { 220, 220, 220 })
    local cwid = (bw - 20 * sc) / #ROLE_ORDER
    for i, r in ipairs(ROLE_ORDER) do
      local c = p.roles[r] or NORMAL[r]
      if kind then c = simulate(c, kind) end
      local bx = x0 + 10 * sc + (i - 1) * cwid
      rect(cv, tex, bx, y + 14 * sc, cwid - 6 * sc, 24 * sc, c, 255)
      if opt("tags") then text(cv, (r:upper()), bx + 2 * sc, y + 40 * sc, sc * 0.6, T.textSel or { 255, 255, 255 }) end
      n = n + 1
    end
  end
  row(y0 + 30 * sc, "As shown", nil)
  if showSim then row(y0 + 92 * sc, "As seen with " .. (p.sim == "deut" and "deuteranopia" or p.sim == "prot" and "protanopia" or "tritanopia"), p.sim) end
  local c1 = contrast(T.text or { 220, 220, 220 }, T.bg or { 12, 10, 8 })
  text(cv, string.format("Text on panel: contrast %.1f : 1  (4.5 or more is comfortable)", c1), x0 + 10 * sc, y0 + bh - 20 * sc, sc * 0.55, T.dim or { 160, 160, 160 })
  lastDraw.calls = 6 + n * 3
end)

-- ------------------------------------------------------------------ command and menu
local function cycle(dir)
  local idx = 1
  for i, n in ipairs(ORDER) do if n == active then idx = i end end
  idx = ((idx - 1 + (dir or 1)) % #ORDER) + 1
  return ORDER[idx]
end
local function say(t) forge.log("colorblind: " .. t); if ForgeMenu and ForgeMenu.flash then pcall(ForgeMenu.flash, t) end end
local function status()
  local p = PALETTES[active] or PALETTES.off
  local t = themeTable("gold")
  forge.log(string.format("colorblind: palette %s (%s), menu themes %s, preview %s", active, p.label, t and "reachable" or "not found (Forge menu missing)", previewUntil and "on" or "off"))
end

forge.command("colorblind", function(args)
  local a = tostring(args or ""):lower():gsub("^%s+", ""):gsub("%s+$", "")
  if a == "" or a == "status" or a == "help" then
    status()
    forge.log("usage: colorblind off | deuteranopia | protanopia | tritanopia | high contrast | next | preview | test")
    forge.log("palettes: " .. table.concat(ORDER, ", "))
  elseif a == "next" then local n = cycle(1); ForgeTheme.set(n); say("palette: " .. n)
  elseif a == "preview" then pcall(S.set, MOD, "preview", not (previewUntil ~= nil))
  elseif a == "test" then
    -- a self check you can run in the game: do the meaning colours stay apart for the chosen palette?
    local p = PALETTES[active] or PALETTES.off
    local worst, pair = 1e9, ""
    for i = 1, #ROLE_ORDER do for j = i + 1, #ROLE_ORDER do
      local x, y = p.roles[ROLE_ORDER[i]], p.roles[ROLE_ORDER[j]]
      local d = distance(simulate(x, p.sim), simulate(y, p.sim))
      if d < worst then worst, pair = d, ROLE_ORDER[i] .. "/" .. ROLE_ORDER[j] end
    end end
    forge.log(string.format("colorblind test: closest pair %s, colour difference %.0f as seen by %s (25+ is clearly different)", pair, worst, p.sim or "normal vision"))
  elseif PALETTES[a] then local ok = ForgeTheme.set(a); say(ok and ("palette: " .. a) or "could not set the palette")
  else forge.log("colorblind: unknown palette '" .. a .. "' (try: colorblind help)") end
end)

local function onForgeMenu(fn) if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end end
onForgeMenu(function() ForgeMenu.page("Colour vision", function()
  local rows = {
    { label = function() return "Palette: " .. ForgeTheme.label() end, kind = "enum", name = "Palette", value = function() return ForgeTheme.label() end,
      enter = function() ForgeTheme.set(cycle(1)) end, left = function() ForgeTheme.set(cycle(-1)) end, right = function() ForgeTheme.set(cycle(1)) end,
      hint = function() return "Left / right changes it. The Forge menu and the HUD panels follow at once" end },
    { label = function() return "Preview card: " .. (previewUntil and "ON" or "off") end, kind = "bool", name = "Preview card", on = function() return previewUntil ~= nil end,
      enter = function() pcall(S.set, MOD, "preview", not previewUntil) end,
      hint = function() return "Shows good / bad / warning / info colours with words, and how they look with this colour vision" end },
    { label = function() return "Words next to colours: " .. (opt("tags") and "ON" or "off") end, kind = "bool", name = "Words next to colours", on = function() return opt("tags") end,
      enter = function() S.nudge(MOD, "tags", 1) end },
  }
  for _, r in ipairs(ROLE_ORDER) do
    rows[#rows + 1] = { label = function() local c = ForgeTheme.color(r); return string.format("%s: %d, %d, %d", ROLE_WORD[r], c[1], c[2], c[3]) end, kind = "info" }
  end
  rows[#rows + 1] = { label = function() return "Changes the Forge menu and the panels that read its theme. Panels with their own colours stay as they are." end, kind = "info" }
  return rows
end, { group = "Screen", info = "Colour-blind palettes and high contrast" }) end)

