-- Bestiary: live enemy intel (name, health, speed, resistances when the game exposes them), kill counts, discovered entries kept between games and a hover card. Console: bestiary | bestiary <name> | bestiary hud on|off | bestiary reset confirm
-- Needs: forgenet (cached handles), optional forgemenu (page), achievements (title for a full page), forgemult (health shown without the multipliers)
-- Entries are found when an enemy spawns and filled in from a live enemy a moment later. More kills unlock more lines of an entry (name, then health and speed,
-- then resistances) so the book is something you grow, not a spoiler; switch the gates off in the settings. The mod only reads the game: nothing to restore.
-- The hover card needs the HUD pass (Canvas.Project), the same way the combat HUD draws enemy bars. Status: tested in the game (docs/feature-matrix.md).
-- (the percent resistance names in RES_PROPS are guesses the game does not have; the real intel is the damage-taken multipliers in MULT_PROPS).
local S = forge.settings
local MOD = "bestiary"
S.declare(MOD, {
  { key = "enabled", type = "bool", default = true, label = "Bestiary on", desc = "Off: no entries are added or counted", group = "General" },
  { key = "hud", type = "bool", default = true, label = "Hover card", desc = "A small card about the enemy under the mouse pointer, or under the crosshair while the game hides the pointer (also toggled by 'bestiary hud')", group = "Hover card" },
  { key = "radius", type = "int", default = 70, min = 20, max = 250, step = 10, label = "Hover radius (pixels)", desc = "How close the pointer must be to an enemy on screen", group = "Hover card" },
  { key = "candidates", type = "int", default = 9, min = 3, max = 40, step = 1, label = "Enemies checked per frame", desc = "Only the nearest enemies to your hero can be hovered; lower is cheaper", group = "Hover card" },
  { key = "scale", type = "number", default = 1.0, min = 0.6, max = 2, step = 0.1, label = "Card size", desc = "Text size of the hover card", group = "Hover card" },
  { key = "in_menu", type = "bool", default = false, label = "Keep the card while the Forge menu is open", desc = "Normally hidden so it does not cover the menu", group = "Hover card" },
  { key = "gates", type = "bool", default = true, label = "Unlock lines with kills", desc = "Off: every line is shown from the first sight", group = "Intel" },
  { key = "gate_stats", type = "int", default = 5, min = 0, max = 200, step = 1, label = "Kills to see health and speed", desc = "Of that kind of enemy", group = "Intel" },
  { key = "gate_resist", type = "int", default = 25, min = 0, max = 1000, step = 5, label = "Kills to see resistances", desc = "Of that kind of enemy", group = "Intel" },
  { key = "flash", type = "bool", default = true, label = "Announce new entries", desc = "A short message the first time an enemy kind is seen", group = "General" },
  { key = "title_at", type = "int", default = 10, min = 0, max = 100, step = 1, label = "Title at this many entries (0 = none)", desc = "Pays the title Naturalist once (needs the achievements mod)", group = "General" },
}, { label = "Bestiary" })
local function opt(k) return S.get(MOD, k) end
local floor = math.floor
local function try(f, d) local ok, v = pcall(f); if ok and v ~= nil then return v end return d end
local function alive(o) return o ~= nil and pcall(function() return o:path() end) end
local function say(t) forge.log("BESTIARY: " .. t); if opt("flash") and ForgeMenu and ForgeMenu.flash then ForgeMenu.flash(t) end end

Bestiary = Bestiary or {}
local RES_PROPS = { "PhysicalResistance", "FireResistance", "ColdResistance", "LightningResistance", "PoisonResistance", "MagicResistance" }   -- guesses: the game has none of these (checked on an Orc), kept in case a custom enemy adds one
-- real damage-taken multipliers of DunDefEnemy / DunDefPawn (found with forge.describe, read on an Orc in the game: 1.0)
local MULT_PROPS = { { "PawnDamageResistanceModifier", "heroes" }, { "TowerDamageResistanceMultiplier", "defenses" } }
local MAX_ENTRIES = 200

-- ------------------------------------------------------------------ the book (stored from a timer: see MODDING.md "store")
local book = forge.recall("book", nil) or {}
book.entries = type(book.entries) == "table" and book.entries or {}
book.titled = book.titled == true
local dirty = false
local function touch() dirty = true end
forge.every(2, function() if dirty then dirty = false; forge.store("book", book) end end)
local function count() local n = 0; for _ in pairs(book.entries) do n = n + 1 end return n end
function Bestiary.entries() return book.entries end
function Bestiary.count() return count() end
function Bestiary.entry(cls) return book.entries[cls] end
function Bestiary.titled() return book.titled end

local function nameOfClass(cls) return (tostring(cls):gsub("^DunDef", ""):gsub("^Enemy_?", ""):gsub("_", " ")) end
function Bestiary.find(text)   -- by class or display name, case-insensitive, exact first then contains
  text = tostring(text or ""):lower(); if text == "" then return nil end
  local part
  for cls, e in pairs(book.entries) do
    local n = tostring(e.name or nameOfClass(cls)):lower()
    if n == text or cls:lower() == text then return cls, e end
    if not part and (n:find(text, 1, true) or cls:lower():find(text, 1, true)) then part = cls end
  end
  return part, part and book.entries[part]
end
-- which lines of an entry are unlocked
function Bestiary.unlocked(e)
  if not opt("gates") then return { stats = true, resist = true } end
  local k = e and e.kills or 0
  return { stats = k >= opt("gate_stats"), resist = k >= opt("gate_resist") }
end

-- ------------------------------------------------------------------ finding and filling entries
local pcCache, pcT = nil, -100      -- the local player controller, looked up rarely
local tracked, order = {}, {}      -- id -> enemy ; list of candidates (nearest first), refreshed by a timer
local needIntel = {}               -- class -> an enemy to read once
local dead = {}
local function oid(o) return try(function() return o:id() end, nil) end
local function clsOf(e) return tostring(try(function() return e:class() end, "")) end
local nameCache = {}
local function displayName(e, cls)
  local n = nameCache[cls]; if n then return n end
  n = tostring(try(function() return forge.call(e, "GetDescriptiveName") end, ""))
  if n == "" or n == "nil" then n = nameOfClass(cls) end
  nameCache[cls] = n
  return n
end
forge.after("DunDefGameReplicationInfo.PostBeginPlay", function() tracked, order, needIntel, dead, nameCache, pcCache, pcT = {}, {}, {}, {}, {}, nil, -100 end)
forge.after("DunDefEnemy.PostBeginPlay", function(call)
  if not opt("enabled") then return end
  local e = call:self()
  local cls = clsOf(e); if cls == "" then return end
  local id = oid(e); if id then tracked[id] = e; dead[id] = nil end
  local ent = book.entries[cls]
  if not ent then
    if count() >= MAX_ENTRIES then return end
    ent = { name = displayName(e, cls), seen = 0, kills = 0, first = os.time() }
    book.entries[cls] = ent
    needIntel[cls] = e
    say("new entry: " .. ent.name .. " (" .. count() .. " in the book)")
    local at = opt("title_at")
    if at > 0 and count() >= at and not book.titled and Ach and Ach.grantTitle then
      book.titled = true; pcall(Ach.grantTitle, "Naturalist", "bestiary")
    end
  end
  ent.seen = ent.seen + 1; touch()
  if not ent.hp or ent.v ~= 2 then needIntel[cls] = needIntel[cls] or e end     -- (v 2: entries made by an older version read the damage-taken multipliers too)
end)
forge.after("DunDefEnemy.Died", function(call)
  if not opt("enabled") then return end
  local e = call:self()
  local id = oid(e)
  if id then if dead[id] then return end; dead[id] = true; tracked[id] = nil end
  local ent = book.entries[clsOf(e)]
  if ent then ent.kills = ent.kills + 1; touch() end
end)

local function mainMult()
  local m = ForgeNet and ForgeNet.first and ForgeNet.first("Main", 30)
  local v = m and try(function() return m:get("GlobalEnemyHealthMultiplier") end, 1) or 1
  v = tonumber(v) or 1
  return v > 0 and v or 1
end
local function readIntel(cls, e)
  local ent = book.entries[cls]; if not ent or not alive(e) then return end
  local hp = tonumber(try(function() return e:get("HealthMax") end, 0)) or 0
  if hp > 0 then ent.hp = floor(hp / mainMult() + 0.5) end
  local sp = tonumber(try(function() return e:get("GroundSpeed") end, 0)) or 0
  if sp > 0 then ent.speed = floor(sp + 0.5) end
  ent.v = 2
  ent.boss = try(function() return e:get("CurrentBreakpoint") end, nil) ~= nil
  local res = {}
  for _, p in ipairs(RES_PROPS) do
    local ok, v = pcall(function() return e:get(p) end)
    if ok and tonumber(v) then res[(p:gsub("Resistance$", ""):lower())] = tonumber(v) end
  end
  if next(res) then ent.res = res end
  local mult = {}
  for _, m in ipairs(MULT_PROPS) do
    local ok, v = pcall(function() return e:get(m[1]) end)
    if ok and tonumber(v) then mult[m[2]] = tonumber(v) end
  end
  if next(mult) then ent.mult = mult end
  touch()
end
-- slow refresh: read waiting intel, drop dead handles, keep the nearest enemies for the hover card
local function refresh()
  for cls, e in pairs(needIntel) do readIntel(cls, e); needIntel[cls] = nil end
  if forge.time() - pcT > 30 or (pcCache ~= nil and not alive(pcCache)) then pcCache = ForgeNet and ForgeNet.localPC and ForgeNet.localPC(); pcT = forge.time() end   -- (forge.all is 7 ms: look for the local hero rarely)
  local pawn = pcCache and try(function() return pcCache:get("Pawn") end)
  local here = pawn and try(function() return pawn:get("Location") end)
  local list = {}
  for id, e in pairs(tracked) do
    if not alive(e) then tracked[id] = nil
    else
      local d = 0
      if here then local l = try(function() return e:get("Location") end); if l then d = (l.x - here.x) ^ 2 + (l.y - here.y) ^ 2 end end
      list[#list + 1] = { e = e, d = d }
    end
  end
  table.sort(list, function(a, b) return a.d < b.d end)
  order = {}
  for i = 1, math.min(#list, opt("candidates")) do order[i] = list[i].e end
end
forge.every(1, function() if opt("enabled") and (opt("hud") or next(needIntel)) then refresh() end end)
-- enemies that were already there when the mod was (re)loaded: adopt them once (one forge.all, 7 ms)
forge.timer(1.5, function()
  if not opt("enabled") then return end
  for _, e in ipairs(forge.all("DunDefEnemy")) do local id = oid(e); if id and not dead[id] and not tracked[id] then tracked[id] = e end end
end)
Bestiary.refresh = refresh

-- ------------------------------------------------------------------ text of an entry
function Bestiary.lines(cls)
  local e = book.entries[cls]; if not e then return {} end
  local u = Bestiary.unlocked(e)
  local out = { (e.name or nameOfClass(cls)) .. (e.boss and "  [boss]" or "") }
  if u.stats then
    out[#out + 1] = "Health " .. (e.hp or "?") .. "   Speed " .. (e.speed or "?")
  else out[#out + 1] = "Health and speed: defeat " .. math.max(0, opt("gate_stats") - e.kills) .. " more" end
  if u.resist then
    if e.res then
      local p = {}
      for k, v in pairs(e.res) do p[#p + 1] = string.format("%s %.0f%%", k, v * (math.abs(v) <= 1 and 100 or 1)) end
      table.sort(p); out[#out + 1] = "Resists: " .. table.concat(p, ", ")
    elseif not e.mult then out[#out + 1] = "Resists: unknown (not exposed)" end
    if e.mult then
      local p = {}
      for k, v in pairs(e.mult) do p[#p + 1] = string.format("%s x%.2f", k, v) end
      table.sort(p); out[#out + 1] = "Damage taken: " .. table.concat(p, ", ")
    end
  else out[#out + 1] = "Resistances: defeat " .. math.max(0, opt("gate_resist") - e.kills) .. " more" end
  out[#out + 1] = string.format("Seen %d   Defeated %d", e.seen or 0, e.kills or 0)
  return out
end

-- ------------------------------------------------------------------ console and menu
local resetAt = 0
local function sorted()
  local l = {}
  for cls, e in pairs(book.entries) do l[#l + 1] = { cls = cls, e = e } end
  table.sort(l, function(a, b) if a.e.kills ~= b.e.kills then return a.e.kills > b.e.kills end return a.cls < b.cls end)
  return l
end
forge.command("bestiary", function(args)
  local a, rest = tostring(args or ""):match("^%s*(%S*)%s*(.-)%s*$")
  local la = a:lower()
  if la == "hud" then
    local v = rest:lower()
    S.set(MOD, "hud", v == "on" or (v ~= "off" and not opt("hud")))
    return forge.log("bestiary hover card " .. (opt("hud") and "on" or "off"))
  elseif la == "reset" then
    if rest == "confirm" and forge.time() - resetAt < 30 then book.entries = {}; book.titled = false; touch(); forge.log("bestiary: the book is empty again")
    else resetAt = forge.time(); forge.log("bestiary reset forgets every entry: type 'bestiary reset confirm' within 30 seconds") end
    return
  elseif la == "stats" then
    local kills = 0; for _, e in pairs(book.entries) do kills = kills + e.kills end
    return forge.log(string.format("bestiary: %d entries, %d enemies defeated", count(), kills))
  elseif la ~= "" and la ~= "list" and la ~= "help" then
    local cls = Bestiary.find(a .. (rest ~= "" and (" " .. rest) or ""))
    if not cls then return forge.log("bestiary: no entry called '" .. a .. "' (try 'bestiary list')") end
    for _, l in ipairs(Bestiary.lines(cls)) do forge.log("  " .. l) end
    return
  end
  if la == "help" then return forge.log("usage: bestiary [list|<name>|stats|hud on|off|reset confirm]") end
  local l = sorted()
  forge.log(string.format("bestiary: %d entries", #l))
  for i = 1, math.min(#l, 15) do forge.log(string.format("  %-18s seen %d, defeated %d", l[i].e.name or l[i].cls, l[i].e.seen or 0, l[i].e.kills or 0)) end
  if #l > 15 then forge.log("  ... and " .. (#l - 15) .. " more") end
end)

local function onForgeMenu(fn) if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end end
onForgeMenu(function()
  ForgeMenu.page("Bestiary", function()
    local rows = {
      { label = function() return "Bestiary: " .. (opt("enabled") and "ON" or "off") end, enter = function() S.set(MOD, "enabled", not opt("enabled")) end, hint = function() return count() .. " entries" end },
      { label = function() return "Hover card: " .. (opt("hud") and "on" or "off") end, enter = function() S.set(MOD, "hud", not opt("hud")) end },
    }
    local l = sorted()
    for i = 1, math.min(#l, 12) do
      local item = l[i]
      rows[#rows + 1] = { label = function() return (item.e.name or item.cls) .. ": " .. (item.e.kills or 0) .. " defeated" end, hint = function() return table.concat(Bestiary.lines(item.cls), " | ") end }
    end
    if #l == 0 then rows[#rows + 1] = { label = function() return "(no entries yet: meet some enemies)" end } end
    return rows
  end, { group = "Gameplay", info = "Enemy intel and kill counts" })
end)

-- ------------------------------------------------------------------ the hover card (drawn from the HUD pass, where Canvas.Project works)
local WHITE = { r = 1, g = 1, b = 1, a = 1 }
forge.after("DunDefHUD.PostRender", function(call)
  if not (opt("enabled") and opt("hud")) or #order == 0 then return end
  if ForgeMenu and ForgeMenu.isOpen and ForgeMenu.isOpen() and not opt("in_menu") then return end
  local cv = try(function() return call:self():get("Canvas") end); if not cv then return end
  local cw, ch = tonumber(cv:get("SizeX")) or 1024, tonumber(cv:get("SizeY")) or 768
  -- the game hides the pointer while you play (the mouse turns the camera): then the card is about the enemy under the crosshair, in the middle of the screen
  local cur = forge.cursor()
  local mx, my = cw / 2, ch / 2
  if cur and cur.visible ~= false and cur.w and cur.w > 0 then mx, my = cur.x / cur.w * cw, cur.y / cur.h * ch end
  local r2 = opt("radius") ^ 2
  local best, bd
  for i = 1, #order do
    local e = order[i]
    local ok, sx, sy = pcall(function()
      local l = e:get("Location")
      local p = forge.call(cv, "Project", { x = l.x, y = l.y, z = l.z + 60 })
      if p and p.z ~= nil and p.z > 0 then return p.x, p.y end
    end)
    if ok and sx then
      local d = (sx - mx) ^ 2 + (sy - my) ^ 2
      if d <= r2 and (not bd or d < bd) then best, bd = e, d end
    end
  end
  if not best then return end
  local cls = clsOf(best)
  local ent = book.entries[cls]; if not ent then return end
  local lines = Bestiary.lines(cls)
  local hp, mx2 = tonumber(try(function() return best:get("Health") end, 0)) or 0, tonumber(try(function() return best:get("HealthMax") end, 0)) or 0
  if Bestiary.unlocked(ent).stats and mx2 > 0 then lines[2] = string.format("Health %d / %d   Speed %s", floor(hp), floor(mx2), tostring(ent.speed or "?")) end
  local sc = (forge.call(cv, "GetNudgedScaleTo768", 0.5) or 1) * opt("scale")
  local tex = cv:get("DefaultTexture")
  local w, h = 230 * sc, (#lines * 16 + 8) * sc
  local x, y = math.min(mx + 24, cw - w - 4), math.min(my + 16, ch - h - 4)
  if tex then
    forge.call(cv, "SetDrawColor", 12, 10, 8, 200); forge.call(cv, "SetPos", x, y)
    forge.call(cv, "DrawTile", tex, w, h, 0, 0, tex:get("SizeX"), tex:get("SizeY"))
  end
  for i, line in ipairs(lines) do
    if i == 1 then forge.call(cv, "SetDrawColor", 245, 205, 100, 255) else forge.call(cv, "SetDrawColor", 215, 205, 170, 255) end
    forge.call(cv, "SetPos", x + 6 * sc, y + (4 + (i - 1) * 16) * sc)
    forge.call(cv, "DrawTextShadowed", line, false, sc, sc, false, false, WHITE, -1, -1, -1, -1)
  end
end)
