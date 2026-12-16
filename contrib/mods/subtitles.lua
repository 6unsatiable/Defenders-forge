-- Subtitles: a text log of the important things that happen (wave start, bosses, drops, hero down, achievements, victory), for players who miss sounds and
-- screen flashes, and for screen readers that read the Forge log.   Tested in the game (see docs/accessibility.md and docs/feature-matrix.md).
--   Console: subtitles [on|off|clear|history|test|say <text>|size <n>]       Forge menu: "Subtitles" (switches, size, position, last lines)
-- Every line has a word tag ([WAVE], [BOSS], [LOOT], [DOWN], [ACHIEVEMENT], [VICTORY] ...) so the meaning never depends on a colour. The panel shows the newest
-- "lines" lines, each for "life" seconds, and the last "history" lines are kept for the history page and "subtitles history".
-- Other mods:  Subtitles.say("text", kind)   kinds: info wave boss loot down achievement victory defeat level notice      Subtitles.history() -> list of { text, kind, t }
-- Display only: nothing in the game is changed, so no host authority is needed; every player sees what happens on their own screen.
-- Needs for the sources: forgeprogress.lua (drops, through Progress.on("drop")), achievements.lua (Ach.onUnlock); without them those lines are simply missing.
-- Cost: the hooks do a table lookup per spawned enemy; the panel draws at most (lines + 2) rows, about 8 canvas calls per row, and only while there are lines to show.
local S = forge.settings
local MOD = "subtitles"
local floor, max, min = math.floor, math.max, math.min
local WHITE = { r = 1, g = 1, b = 1, a = 1 }

S.declare(MOD, {
  enabled = { type = "bool", default = false, label = "Subtitles", order = 1, desc = "A text panel with the important events of the game" },
  lines = { type = "int", default = 5, min = 2, max = 15, step = 1, label = "Lines shown", order = 2, desc = "How many of the newest lines are on the screen at once" },
  life = { type = "int", default = 12, min = 3, max = 120, step = 1, label = "A line stays for (seconds)", desc = "How long a line stays on screen", order = 3 },
  history = { type = "int", default = 60, min = 10, max = 300, step = 10, label = "Lines kept in the history", order = 4, desc = "Shown on the Subtitles menu page and by 'subtitles history'" },
  scale = { type = "number", default = 1.0, min = 0.6, max = 2.5, step = 0.1, label = "Text size", desc = "Size of the text", order = 5 },
  width = { type = "int", default = 420, min = 200, max = 900, step = 20, label = "Panel width (pixels at 1024 wide)", order = 6, desc = "Longer lines wrap onto a second row" },
  anchor = { type = "choice", default = "bottom center", options = { "top left", "top center", "top right", "bottom left", "bottom center", "bottom right" }, label = "Corner", order = 7,
    desc = "Which corner or edge the panel is placed from; the HUD editor (hudlayout2) moves it with the mouse" },
  off_x = { type = "int", default = 0, min = -1500, max = 1500, step = 10, label = "Distance across", order = 8, desc = "From the left / right edge; at a centre position, the shift from the middle" },
  off_y = { type = "int", default = 30, min = 0, max = 1000, step = 10, label = "Distance down / up", order = 9, desc = "From the top / bottom edge (the default, bottom centre, sits between the hotbar and the hero name)" },
  bg_alpha = { type = "int", default = 150, min = 0, max = 255, step = 15, label = "Background", desc = "Opacity of the panel background (0 = none)", order = 10 },
  contrast = { type = "bool", default = false, label = "High contrast", order = 11, desc = "Solid black background and white text, whatever the colour theme" },
  tags = { type = "bool", default = true, label = "Word tags", order = 12, desc = "[BOSS], [WAVE] ... in front of a line, so colour is not the only signal" },
  to_log = { type = "bool", default = false, label = "Also write lines to the Forge log", order = 13, desc = "For screen readers and for recording what happened" },
  ev_wave = { type = "bool", default = true, label = "Event: wave start and end", desc = "Wave n of m begins, wave cleared", order = 20 },
  ev_boss = { type = "bool", default = true, label = "Event: a boss appears", desc = "A boss-class enemy spawned", order = 21 },
  ev_loot = { type = "bool", default = true, label = "Event: item drops", desc = "Item drops from the chosen quality up", order = 22 },
  loot_tier = { type = "choice", default = "rare", options = { "common", "uncommon", "rare", "epic", "legendary" }, label = "Item drops: from this quality", desc = "Quality tier from which a drop is announced", order = 23 },
  ev_down = { type = "bool", default = true, label = "Event: a hero is down", desc = "A hero was defeated", order = 24 },
  ev_ach = { type = "bool", default = true, label = "Event: achievements", desc = "An achievement was unlocked", order = 25 },
  ev_end = { type = "bool", default = true, label = "Event: victory and defeat", desc = "The level was won or lost", order = 26 },
  ev_level = { type = "bool", default = false, label = "Event: a level was loaded", desc = "A level finished loading", order = 27 },
  ev_notice = { type = "bool", default = true, label = "Event: Forge notices", order = 28, desc = "The short messages of the Forge menu and the mods (chaos wave names, draft offers, ...)" },
}, { label = "Subtitles" })

local cfg = {}
local function loadCfg()
  for _, k in ipairs({ "enabled", "lines", "life", "history", "scale", "width", "anchor", "off_x", "off_y", "bg_alpha", "contrast", "tags", "to_log",
                       "ev_wave", "ev_boss", "ev_loot", "loot_tier", "ev_down", "ev_ach", "ev_end", "ev_level", "ev_notice" }) do cfg[k] = S.get(MOD, k) end
end
loadCfg()

Subtitles = Subtitles or {}
local entries = {}          -- { text, kind, t, rows (wrapped), rowsKey }
local KIND = {
  info = { tag = "INFO", role = nil }, wave = { tag = "WAVE", role = "info" }, boss = { tag = "BOSS", role = "bad" }, loot = { tag = "LOOT", role = "good" },
  down = { tag = "DOWN", role = "bad" }, achievement = { tag = "ACHIEVEMENT", role = "warn" }, victory = { tag = "VICTORY", role = "good" },
  defeat = { tag = "DEFEAT", role = "bad" }, level = { tag = "LEVEL", role = nil }, notice = { tag = "NOTICE", role = nil },
}
local DEFAULT_ROLE = { good = { 120, 220, 130 }, bad = { 240, 110, 100 }, warn = { 255, 210, 90 }, info = { 130, 200, 255 } }
local lastRect            -- { x, y, w, h } of the panel as last drawn (for the HUD editor)
local total = 0

local function trim()
  local keep = cfg.history
  while #entries > keep do table.remove(entries, 1) end
end
function Subtitles.say(text, kind)
  text = tostring(text or ""):gsub("[%c]+", " "):gsub("^%s+", ""):gsub("%s+$", "")
  if text == "" then return false end
  if #text > 160 then text = text:sub(1, 157) .. "..." end
  kind = KIND[kind] and kind or "info"
  local now = forge.time()
  local last = entries[#entries]
  if last and last.text == text and last.kind == kind and now - last.t < 2 then   -- the same line twice in a row: a counter instead of a repeat
    last.n = (last.n or 1) + 1; last.t = now; last.rowsKey = nil
  else
    entries[#entries + 1] = { text = text, kind = kind, t = now, n = 1 }
    trim()
  end
  total = total + 1
  if cfg.to_log then forge.log("subtitle: [" .. KIND[kind].tag .. "] " .. text) end
  return true
end
function Subtitles.history() local l = {}; for i, e in ipairs(entries) do l[i] = { text = e.text, kind = e.kind, t = e.t, n = e.n } end return l end
function Subtitles.clear() entries = {}; lastRect = nil end
function Subtitles.count() return total end
function Subtitles.rect() if not lastRect then return nil end return lastRect.x, lastRect.y, lastRect.w, lastRect.h end   -- the panel as last drawn (canvas pixels)
function Subtitles.visible()   -- how many lines the panel shows right now
  local now, n = forge.time(), 0
  for i = #entries, max(1, #entries - cfg.lines + 1), -1 do if now - entries[i].t < cfg.life then n = n + 1 end end
  return n
end
local function say(kind, text) if cfg.enabled then Subtitles.say(text, kind) end end

-- ------------------------------------------------------------------ the sources
local function gri(call) return call and call:self() end
local function try(f, d) local ok, v = pcall(f); if ok and v ~= nil then return v end return d end

forge.after("DunDefGameReplicationInfo.BeganCombatPhase", function(call)
  if not (cfg.enabled and cfg.ev_wave) then return end
  local g = gri(call)
  local w = g and tonumber(try(function() return g:get("WaveNumber") end, 0)) or 0
  local f = g and tonumber(try(function() return g:get("FinalWaveNumber") end, 0)) or 0
  say("wave", (w > 0 and f > 0) and string.format("Wave %d of %d begins", w, f) or (w > 0 and string.format("Wave %d begins", w)) or "A wave begins")
end)
forge.after("DunDefGameReplicationInfo.EndedCombatPhase", function()
  if cfg.enabled and cfg.ev_wave then say("wave", "Wave cleared") end
end)

local bossClass, seenBoss = {}, {}
local function className(e)
  local c = tostring(try(function() return e:class() end, "enemy"))
  return (c:gsub("^DunDef", ""))
end
forge.after("DunDefEnemy.PostBeginPlay", function(call)
  if not (cfg.enabled and cfg.ev_boss) then return end
  local e = call:self()
  local cls = try(function() return e:class() end, nil)
  if not cls then return end
  local b = bossClass[cls]
  if b == nil then b = pcall(function() return e:get("CurrentBreakpoint") end) and true or false; bossClass[cls] = b end   -- only the boss class has this property
  if not b then return end
  local id = try(function() return e:id() end, nil)   -- (not path(): every object of a class has the same path in the game)
  if id and seenBoss[id] then return end
  if id then seenBoss[id] = true end
  say("boss", "Boss: " .. className(e) .. " appears")
end)

forge.after("DunDefPlayer.Died", function()
  if cfg.enabled and cfg.ev_down then say("down", "A hero was defeated") end
end)
forge.after("DunDefGameReplicationInfo.DoLevelVictory", function()
  if cfg.enabled and cfg.ev_end then say("victory", "Victory! The level is complete") end
end)
forge.after("Main.ShowGameOver", function()
  if cfg.enabled and cfg.ev_end then say("defeat", "Defeat. The level is lost") end
end)
forge.after("DunDefGameReplicationInfo.PostBeginPlay", function()
  bossClass, seenBoss = {}, {}        -- (a new level has new objects; class flags are cheap to find again)
  if cfg.enabled and cfg.ev_level then say("level", "Level loaded") end
end)

-- drops (forgeprogress.lua reads the item a moment after it appeared and tells us its quality tier)
local function onDrop(_, tier, name)
  if not (cfg.enabled and cfg.ev_loot) then return end
  local want = (Progress and Progress.tierIndex and Progress.tierIndex(cfg.loot_tier)) or 3
  local got = (Progress and Progress.tierIndex and Progress.tierIndex(tier)) or 0
  if got >= want then say("loot", string.format("%s dropped: %s", tostring(tier):gsub("^%l", string.upper), tostring(name))) end
end
if Progress and Progress.on then Progress.on("drop", onDrop, "subtitles")
else ProgressLater = ProgressLater or {}; table.insert(ProgressLater, { "drop", onDrop, "subtitles" }) end

local ackOn = false
local function hookAch()
  if ackOn or not (Ach and Ach.onUnlock) then return end
  ackOn = true
  Ach.onUnlock(function(d) if cfg.enabled and cfg.ev_ach and type(d) == "table" then Subtitles.say("Achievement: " .. tostring(d.name), "achievement") end end)
end
hookAch()

-- the notices of the Forge menu (ForgeMenu.flash): wrapped while the mod is on, put back when it is off
local origFlash, wrapper
local function wrapFlash()
  if wrapper or not (ForgeMenu and ForgeMenu.flash) then return end
  origFlash = ForgeMenu.flash
  wrapper = function(t, ...)
    if cfg.enabled and cfg.ev_notice and type(t) == "string" and not t:find("^Achievement:") then pcall(Subtitles.say, t, "notice") end
    return origFlash(t, ...)
  end
  ForgeMenu.flash = wrapper
end
-- (replay.lua wraps ForgeMenu.flash again whenever it finds another function there, so after a while ours may sit inside its wrapper: then it is left in place,
-- doing nothing because "enabled" is off, and a later "on" reuses it instead of wrapping twice)
local function unwrapFlash()
  if wrapper and ForgeMenu and ForgeMenu.flash == wrapper then ForgeMenu.flash = origFlash; wrapper, origFlash = nil, nil end
end
forge.timer(1, function() hookAch(); if cfg.enabled then wrapFlash() end end)
forge.settings.onchange(MOD, function(key, new)
  loadCfg()
  if key == "enabled" then
    if new then wrapFlash() else unwrapFlash(); Subtitles.clear() end
  end
end)

-- ------------------------------------------------------------------ drawing
local function colorOf(kind, T)
  local k = KIND[kind] or KIND.info
  if k.role then
    local c = ForgeTheme and ForgeTheme.color and ForgeTheme.color(k.role)
    if c then return c end
    return DEFAULT_ROLE[k.role]
  end
  return T.textSel or { 255, 255, 255 }
end
local function measure(cv, s, scale)
  if HudLayout and HudLayout.measure then local ok, w = pcall(HudLayout.measure, cv, s, scale); if ok and type(w) == "number" then return w end end
  return #s * 8.4 * scale
end
local function wrap(cv, s, scale, maxw)   -- up to 3 rows
  if measure(cv, s, scale) <= maxw then return { s } end
  local rows, cur = {}, ""
  for word in s:gmatch("%S+") do
    local try_ = cur == "" and word or (cur .. " " .. word)
    if measure(cv, try_, scale) > maxw and cur ~= "" then rows[#rows + 1] = cur; cur = word else cur = try_ end
  end
  if cur ~= "" then rows[#rows + 1] = cur end
  if #rows > 3 then rows[3] = rows[3] .. "..."; for i = #rows, 4, -1 do rows[i] = nil end end
  return rows
end
local function lineText(e)
  local s = e.text .. ((e.n or 1) > 1 and (" x" .. e.n) or "")
  if cfg.tags then s = "[" .. KIND[e.kind].tag .. "] " .. s end
  return s
end

forge.after("DunDefViewportClient.PostRender", function(call)
  if not cfg.enabled then return end
  local editing = HudEdit and HudEdit.isOn and HudEdit.isOn()
  local now = forge.time()
  -- the lines to show: the newest ones that have not expired
  local show = {}
  for i = #entries, max(1, #entries - cfg.lines + 1), -1 do
    local e = entries[i]
    if now - e.t < cfg.life then table.insert(show, 1, e) end
  end
  if #show == 0 then
    if not editing then lastRect = nil; return end
    show = { { text = "Subtitles appear here", kind = "info", t = now, n = 1 } }
  end
  local cv = call:get("Canvas"); if not cv then return end
  local tex = cv:get("DefaultTexture"); if not tex then return end
  local nsc = forge.call(cv, "GetNudgedScaleTo768", 0.5) or 1
  local sc = nsc * cfg.scale
  local cw, ch = cv:get("SizeX") or 1024, cv:get("SizeY") or 768
  local T = (ForgeMenu and ForgeMenu.theme and ForgeMenu.theme()) or { bg = { 12, 10, 8 }, textSel = { 255, 240, 190 } }
  local bw = cfg.width * nsc * cfg.scale
  local inner = bw - 12 * sc
  local lineH = 17 * sc
  -- wrap (cached per entry for this width and size)
  local key = floor(inner) .. ":" .. sc .. ":" .. (cfg.tags and 1 or 0)
  local nrows = 0
  for _, e in ipairs(show) do
    if e.rowsKey ~= key then e.rows = wrap(cv, lineText(e), sc * 0.72, inner); e.rowsKey = key end
    nrows = nrows + #e.rows
  end
  local bh = nrows * lineH + 8 * sc
  local a = cfg.anchor
  local ox, oy = cfg.off_x * nsc, cfg.off_y * nsc
  local x = a:find("left") and ox or a:find("right") and (cw - bw - ox) or ((cw - bw) / 2 + ox)
  local y = a:find("top") and oy or (ch - bh - oy)
  x = max(0, min(x, cw - bw)); y = max(0, min(y, ch - bh))
  lastRect = { x = x, y = y, w = bw, h = bh, cw = cw, ch = ch, nsc = nsc }
  local bg = cfg.contrast and { 0, 0, 0 } or T.bg
  local balpha = cfg.contrast and 255 or cfg.bg_alpha
  forge.call(cv, "SetDrawColor", floor(bg[1]), floor(bg[2]), floor(bg[3]), balpha)
  forge.call(cv, "SetPos", x, y)
  forge.call(cv, "DrawTile", tex, bw, bh, 0, 0, tex:get("SizeX"), tex:get("SizeY"))
  local yy = y + 4 * sc
  for _, e in ipairs(show) do
    local age = now - e.t
    local alpha = 255
    if cfg.life - age < 1 then alpha = floor(255 * max(0.1, cfg.life - age)) end   -- fades out in the last second
    local c = cfg.contrast and { 255, 255, 255 } or colorOf(e.kind, T)
    if cfg.contrast and (e.kind == "boss" or e.kind == "defeat" or e.kind == "down") then c = { 255, 255, 0 } end
    forge.call(cv, "SetDrawColor", floor(c[1]), floor(c[2]), floor(c[3]), alpha)
    for _, row in ipairs(e.rows) do
      forge.call(cv, "SetPos", x + 6 * sc, yy)
      forge.call(cv, "DrawTextShadowed", row, false, sc * 0.72, sc * 0.72, false, false, WHITE, -1, -1, -1, -1)
      yy = yy + lineH
    end
  end
end)

-- the panel can be dragged with the HUD editor (hudlayout2.lua)
local function registerEditor()
  if not (HudEdit and HudEdit.register) then return false end
  HudEdit.register("subtitles", {
    label = "Subtitles",
    rect = function()
      if not lastRect then return nil end
      return lastRect.x, lastRect.y, lastRect.w, lastRect.h
    end,
    move = function(x, y, cw, ch)
      local r = lastRect; if not r then return end
      local nsc = r.nsc or 1
      local a = cfg.anchor
      local offx = a:find("left") and x / nsc or a:find("right") and (cw - x - r.w) / nsc or (x - (cw - r.w) / 2) / nsc
      local offy = a:find("top") and y / nsc or (ch - y - r.h) / nsc
      pcall(S.set, MOD, "off_x", floor(offx + 0.5)); pcall(S.set, MOD, "off_y", floor(max(0, offy) + 0.5))
    end,
    resize = function(dir) pcall(S.nudge, MOD, "scale", dir) end,
    reset = function() for _, k in ipairs({ "off_x", "off_y", "anchor", "scale", "width" }) do pcall(S.reset, MOD, k) end end,
  })
  return true
end
forge.timer(1.5, function() if not registerEditor() then forge.timer(4, registerEditor) end end)

-- ------------------------------------------------------------------ command, hotkey and menu
local function onoff(v) pcall(S.set, MOD, "enabled", v) end
forge.command("subtitles", function(args)
  local a, rest = tostring(args or ""):match("^%s*(%S*)%s*(.-)%s*$")
  a = a:lower()
  if a == "on" or a == "off" then onoff(a == "on"); forge.log("subtitles " .. a)
  elseif a == "clear" then Subtitles.clear(); forge.log("subtitles: cleared")
  elseif a == "test" then
    onoff(true)
    Subtitles.say("Wave 3 of 25 begins", "wave"); Subtitles.say("Boss: Ogre appears", "boss"); Subtitles.say("Epic dropped: Test Sword", "loot")
    Subtitles.say("A hero was defeated", "down"); Subtitles.say("Achievement: Test", "achievement")
  elseif a == "say" and rest ~= "" then Subtitles.say(rest, "info")
  elseif a == "history" then
    local n = #entries
    forge.log("subtitles: the last " .. min(n, 12) .. " of " .. n .. " lines:")
    for i = max(1, n - 11), n do forge.log("  " .. (cfg.tags and "" or ("[" .. KIND[entries[i].kind].tag .. "] ")) .. lineText(entries[i])) end
  elseif a == "size" and tonumber(rest) then forge.log("subtitles: size " .. S.set(MOD, "scale", tonumber(rest)))
  else forge.log(string.format("subtitles: %s, %d line(s) on screen, %d kept, %d in total. Usage: subtitles on|off|clear|history|test|say <text>|size <n>", cfg.enabled and "ON" or "off", Subtitles.visible(), #entries, total)) end
end)
if ForgeKeys and ForgeKeys.register then
  forge.timer(1, function()
    if ForgeKeys and ForgeKeys.register then
      ForgeKeys.register("subtitles_toggle", { label = "Subtitles on / off", default = "None", group = "Screen", desc = "Shows or hides the subtitle panel",
        action = function() local v = S.set(MOD, "enabled", not cfg.enabled); return "Subtitles " .. (v and "on" or "off") end })
    end
  end)
end

local function onForgeMenu(fn) if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end end
onForgeMenu(function() ForgeMenu.page("Subtitles", function()
  local rows = {
    { label = function() return "Subtitles: " .. (cfg.enabled and "ON" or "off") end, kind = "bool", name = "Subtitles", on = function() return cfg.enabled end, enter = function() S.nudge(MOD, "enabled", 1) end,
      hint = function() return "Shows wave starts, bosses, drops, deaths and achievements as text" end },
    { label = function() return "Text size: " .. S.format(S.definition(MOD, "scale"), cfg.scale) end, kind = "num", name = "Text size", value = function() return S.format(S.definition(MOD, "scale"), cfg.scale) end,
      left = function() S.nudge(MOD, "scale", -1) end, right = function() S.nudge(MOD, "scale", 1) end, enter = function() S.nudge(MOD, "scale", 1) end },
    { label = function() return "Lines shown: " .. cfg.lines end, kind = "num", name = "Lines shown", value = function() return tostring(cfg.lines) end,
      left = function() S.nudge(MOD, "lines", -1) end, right = function() S.nudge(MOD, "lines", 1) end, enter = function() S.nudge(MOD, "lines", 1) end },
    { label = function() return "Corner: " .. cfg.anchor end, kind = "enum", name = "Corner", value = function() return cfg.anchor end,
      left = function() S.nudge(MOD, "anchor", -1) end, right = function() S.nudge(MOD, "anchor", 1) end, enter = function() S.nudge(MOD, "anchor", 1) end },
    { label = function() return "High contrast: " .. (cfg.contrast and "ON" or "off") end, kind = "bool", name = "High contrast", on = function() return cfg.contrast end, enter = function() S.nudge(MOD, "contrast", 1) end },
    { label = function() return "Word tags: " .. (cfg.tags and "ON" or "off") end, kind = "bool", name = "Word tags", on = function() return cfg.tags end, enter = function() S.nudge(MOD, "tags", 1) end },
    { label = function() return "Show a test line" end, kind = "action", enter = function() onoff(true); Subtitles.say("This is a subtitle line", "info"); Subtitles.say("Boss: Test appears", "boss") end },
    { label = function() return "Clear the history" end, kind = "action", danger = true, enter = function() Subtitles.clear() end },
    { header = "History (newest first)", label = function() return "History (newest first)" end },
  }
  local n = #entries
  if n == 0 then rows[#rows + 1] = { label = function() return "(nothing yet)" end, kind = "info" } end
  for i = n, max(1, n - 11), -1 do
    local e = entries[i]
    rows[#rows + 1] = { label = function() return lineText(e) end, kind = "info" }
  end
  rows[#rows + 1] = { label = function() return "More settings (events, history size, position)" end, kind = "action", chev = true, enter = function() ForgeMenu.goto_("ms:subtitles") end }
  return rows
end, { group = "Screen", info = "A text log of the important events" }) end)
