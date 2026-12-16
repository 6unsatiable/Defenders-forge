-- Tower lab: damage per placed defense (rolling dps, total, share of the team, dps per defense unit), a timed benchmark with records, and target dummies. Console: lab | lab bench [seconds] | lab dummy [n] [kind] | lab dummy clear | lab reset | lab records | lab overlay
-- Needs: forgenet (host only for dummies, cached handles), optional damagemeter (team total for the share), forgemenu (page)
-- It reads the damage hook of the enemies (like the damage meter) and credits hits whose damage causer is a defense. Dummies are enemies with huge health that stand still
-- and are healed back every half second, so a defense can be measured without waves. They are real enemies (other mods may count them): switch them off with 'lab dummy clear'.
-- Status: tested in the game (docs/feature-matrix.md). A defense's unit cost is TowerUnitCost (read from the tower or its archetype; 1 when absent)
-- (Destroy does not remove an enemy in the real game: removing the dummies kills them with one big hit).
local S = forge.settings
local MOD = "towerlab"
S.declare(MOD, {
  { key = "enabled", type = "bool", default = true, label = "Tower lab on", desc = "Off: no damage is recorded (records are kept)", group = "General" },
  { key = "overlay", type = "bool", default = false, label = "Overlay on screen", desc = "A small table of the best defenses; also 'lab overlay'", group = "Overlay" },
  { key = "rows", type = "int", default = 5, min = 1, max = 12, step = 1, label = "Overlay rows", desc = "How many defenses are listed", group = "Overlay" },
  { key = "overlay_x", type = "int", default = 430, min = 0, max = 1100, step = 10, label = "Overlay: across", desc = "Distance from the left edge", group = "Overlay" },
  { key = "overlay_y", type = "int", default = 480, min = 0, max = 740, step = 10, label = "Overlay: down", desc = "Distance from the top edge", group = "Overlay" },
  { key = "scale", type = "number", default = 0.9, min = 0.5, max = 2, step = 0.1, label = "Overlay: size", desc = "Text size", group = "Overlay" },
  { key = "window", type = "int", default = 20, min = 5, max = 120, step = 5, label = "DPS window (seconds)", desc = "The rolling dps looks back this far", group = "Measuring" },
  { key = "bench_seconds", type = "int", default = 30, min = 5, max = 300, step = 5, label = "Benchmark length (seconds)", desc = "The default for 'lab bench'", group = "Measuring" },
  { key = "dummy_hp", type = "int", default = 1000000, min = 10000, max = 100000000, step = 100000, label = "Dummy health", desc = "A dummy is healed back to this every half second", group = "Dummies" },
  { key = "dummy_max", type = "int", default = 6, min = 1, max = 12, step = 1, label = "Most dummies at once", desc = "A limit so the lab cannot flood the level", group = "Dummies" },
  { key = "dummy_distance", type = "int", default = 600, min = 150, max = 2500, step = 50, label = "Dummy distance from you", desc = "Spawn distance in front of the hero", group = "Dummies" },
  { key = "dummy_kind", type = "choice", default = "Goblin", options = { "Goblin", "Kobold", "Orc", "Ogre", "Skeleton", "DarkElf" }, label = "Dummy enemy kind", desc = "The shape of the target (its health is replaced). An Ogre hits so hard it destroys a nearby defense in seconds (seen live) and shows a boss bar", group = "Dummies" },
}, { label = "Tower lab" })
local function opt(k) return S.get(MOD, k) end
local floor = math.floor
local function try(f, d) local ok, v = pcall(f); if ok and v ~= nil then return v end return d end
local function alive(o) return o ~= nil and pcall(function() return o:path() end) end
local function say(t) forge.log("LAB: " .. t) end
local function isHost() return not ForgeNet or ForgeNet.isHost() end

TowerLab = TowerLab or {}
local MAX_TOWERS = 40

local towers = {}       -- id -> { id, name, lvl, units, dmg, hits, first, last, log = { {t, d} ... }, obj }
local dummies = {}      -- id -> enemy
local dummyHits = {}    -- total damage dealt to dummies (this lab session)
local bench             -- { t0, secs, base = { id -> dmg at start } }
local rows = {}         -- the overlay table, rebuilt by a timer
local team = { dmg = 0 }

local records = forge.recall("records", nil) or {}
records.best = type(records.best) == "table" and records.best or {}
local dirty = false
forge.every(2, function() if dirty then dirty = false; forge.store("records", records) end end)

local function clsName(o)
  local n = tostring(try(function() return o:class() end, "")):gsub("^DunDefTower_?", ""):gsub("^DunDef", "")
  return n ~= "" and n or "Tower"
end
local function isTower(o)
  if not o then return false end
  local cls = tostring(try(function() return o:class() end, ""))
  if cls:find("^DunDefTower") then return true end
  return try(function() return o:isA("DunDefTower") end, false) == true
end
local function unitsOf(t)
  local u = tonumber(try(function() return t:get("TowerUnitCost") end, nil))
  if not u then u = tonumber(try(function() return forge.call(t, "GetBaseArchetype"):get("TowerUnitCost") end, nil)) end
  return (u and u > 0) and u or 1
end

forge.after("DunDefGameReplicationInfo.PostBeginPlay", function() towers, dummies, bench, rows = {}, {}, nil, {} end)

-- ------------------------------------------------------------------ recording
forge.after("DunDefEnemy.TakeDamage", function(call)
  if not opt("enabled") then return end
  local amount = tonumber(call:get("DamageAmount")) or 0
  if amount <= 0 then return end
  local causer = call:get("DamageCauser")
  local self_ = call:self()
  local did = try(function() return self_:id() end, nil)
  if did and dummies[did] then dummyHits.total = (dummyHits.total or 0) + amount end
  if not isTower(causer) then return end
  local id = try(function() return causer:id() end, nil); if not id then return end
  local now = forge.time()
  local t = towers[id]
  if not t then
    local n = 0; for _ in pairs(towers) do n = n + 1 end
    if n >= MAX_TOWERS then return end
    t = { id = id, name = clsName(causer), lvl = 1, units = unitsOf(causer), dmg = 0, hits = 0, first = now, log = {} }
    towers[id] = t
  end
  t.obj = causer; t.dmg = t.dmg + amount; t.hits = t.hits + 1; t.last = now
  local log = t.log
  local lastE = log[#log]
  if lastE and now - lastE[1] < 0.25 then lastE[2] = lastE[2] + amount else log[#log + 1] = { now, amount } end
  team.dmg = team.dmg + amount
end)

-- ------------------------------------------------------------------ numbers
local function dpsOf(t, now)
  local w = opt("window")
  local sum, oldest = 0, now
  local keep = {}
  for _, e in ipairs(t.log) do if now - e[1] <= w then keep[#keep + 1] = e; sum = sum + e[2]; if e[1] < oldest then oldest = e[1] end end end
  t.log = keep
  if sum == 0 then return 0 end
  local span = math.max(1, math.min(w, now - math.min(oldest, t.first)))
  return sum / span
end
function TowerLab.snapshot()
  local now = forge.time()
  local out, total = {}, 0
  for _, t in pairs(towers) do total = total + t.dmg end
  local meter = DamageMeter and try(function() return DamageMeter.snapshot("level") end, nil)
  for _, t in pairs(towers) do
    local dps = dpsOf(t, now)
    out[#out + 1] = { id = t.id, name = t.name, lvl = t.lvl, units = t.units, dps = dps, eff = dps / t.units, total = t.dmg, hits = t.hits,
      share = total > 0 and t.dmg / total or 0, ofTeam = (meter and meter.total and meter.total > 0) and t.dmg / meter.total or nil }
  end
  table.sort(out, function(a, b) if a.dps ~= b.dps then return a.dps > b.dps end if a.total ~= b.total then return a.total > b.total end return a.id < b.id end)
  return out, total
end
function TowerLab.towers() return towers end
function TowerLab.dummies() local n = 0; for _ in pairs(dummies) do n = n + 1 end return n end
function TowerLab.isDummy(e) local id = try(function() return e:id() end, nil); return id ~= nil and dummies[id] ~= nil end
function TowerLab.records() return records.best end

-- levels and aliveness are read on a slow timer, not in the damage hook
forge.every(0.5, function()
  if opt("enabled") then
    for id, t in pairs(towers) do
      if t.obj and alive(t.obj) then t.lvl = floor(tonumber(try(function() return t.obj:get("UpgradeLevel") end, t.lvl)) or t.lvl) end
    end
    if next(dummies) then
      local hp = opt("dummy_hp")
      for id, e in pairs(dummies) do
        if alive(e) then pcall(function() e:set("Health", e:get("HealthMax") or hp); e:set("Physics", 0) end) else dummies[id] = nil end
      end
    end
    if opt("overlay") then rows = TowerLab.snapshot() end
    if bench and forge.time() - bench.t0 >= bench.secs then TowerLab.finishBench() end
  end
end)

-- ------------------------------------------------------------------ benchmark
function TowerLab.startBench(secs)
  secs = math.max(5, math.min(300, floor(tonumber(secs) or opt("bench_seconds"))))
  local base = {}
  for id, t in pairs(towers) do base[id] = { dmg = t.dmg, hits = t.hits } end
  bench = { t0 = forge.time(), secs = secs, base = base }
  say(string.format("benchmark started: %d seconds (%d defense(s) known%s)", secs, (function() local n = 0 for _ in pairs(towers) do n = n + 1 end return n end)(), next(dummies) and "" or "; no dummies: 'lab dummy' gives them something to hit"))
end
function TowerLab.finishBench()
  if not bench then return nil end
  local b = bench; bench = nil
  local res = {}
  for id, t in pairs(towers) do
    local base = b.base[id] or { dmg = 0, hits = 0 }
    local d = t.dmg - base.dmg
    if d > 0 then res[#res + 1] = { name = t.name, lvl = t.lvl, units = t.units, dps = d / b.secs, eff = d / b.secs / t.units, total = d } end
  end
  table.sort(res, function(a, c) return a.dps > c.dps end)
  say(string.format("benchmark finished (%d s): %d defense(s) dealt damage", b.secs, #res))
  for i, r in ipairs(res) do
    say(string.format("  %d. %s L%d: %.0f dps, %.1f per unit, %d total", i, r.name, r.lvl, r.dps, r.eff, floor(r.total)))
    local key = r.name .. "-L" .. r.lvl
    local old = records.best[key]
    if not old or r.dps > old.dps then records.best[key] = { dps = floor(r.dps * 10) / 10, eff = floor(r.eff * 10) / 10, secs = b.secs, units = r.units }; dirty = true; say("    new record for " .. key) end
  end
  TowerLab.lastBench = res
  return res
end
function TowerLab.reset() towers = {}; team = { dmg = 0 }; dummyHits = {}; bench = nil; rows = {} end

-- ------------------------------------------------------------------ dummies
local ENEMY_KINDS = { Goblin = true, Kobold = true, Orc = true, Ogre = true, Skeleton = true, DarkElf = true }
function TowerLab.spawnDummies(n, kind)
  if ForgeNet and not ForgeNet.hostOnly("Tower lab dummies") then return 0 end
  kind = kind or opt("dummy_kind")
  if not ENEMY_KINDS[kind] then say("unknown enemy kind '" .. tostring(kind) .. "' (" .. "Goblin Kobold Orc Ogre Skeleton DarkElf)"); return 0 end
  local pc = ForgeNet and ForgeNet.localPC and ForgeNet.localPC()
  local pawn = pc and try(function() return pc:get("Pawn") end)
  local arch = (ForgeCache and ForgeCache.find or forge.find)("DunDefArchetypes.Enemy" .. kind)
  if not (pawn and arch) then say("dummies need a hero in a level"); return 0 end
  local have = 0; for _ in pairs(dummies) do have = have + 1 end
  n = math.max(1, math.min(floor(tonumber(n) or 3), opt("dummy_max") - have))
  if n <= 0 or opt("dummy_max") - have <= 0 then say("the lab already has " .. have .. " dummies (limit " .. opt("dummy_max") .. ")"); return 0 end
  local loc, rot = pawn:get("Location"), pawn:get("Rotation")
  local made = 0
  for i = 1, n do
    local a = (rot.yaw or 0) * math.pi / 32768 + (i - (n + 1) / 2) * 0.45
    local at = { x = loc.x + math.cos(a) * opt("dummy_distance"), y = loc.y + math.sin(a) * opt("dummy_distance"), z = loc.z + 60 }
    local ok, e = pcall(forge.call, pawn, "Spawn", arch:get("Class"), nil, nil, at, { pitch = 0, yaw = (rot.yaw or 0) + 32768, roll = 0 }, arch, true)
    if ok and e then
      local id = try(function() return e:id() end, nil)
      if id then
        pcall(function() e:set("HealthMax", opt("dummy_hp")); e:set("Health", opt("dummy_hp")) end)
        pcall(function() e:set("GroundSpeed", 0) end)
        pcall(function() e:set("ExtraMovementSpeedMultiplier", 0) end)
        pcall(function() e:set("Physics", 0) end)     -- PHYS_None: the game recomputes GroundSpeed, so a dummy with only a zero speed still walked up to the defenses (seen live); held in place here and again in the heal timer
        dummies[id] = e; made = made + 1
      end
    end
  end
  say(string.format("%d dummy(ies) placed (%d health each, still)", made, opt("dummy_hp")))
  return made
end
function TowerLab.clearDummies()
  local n = 0
  for id, e in pairs(dummies) do
    if alive(e) then
      -- the game refuses Destroy on an enemy (it returns false, checked live) and LifeSpan does nothing: the dummy is killed with one huge hit, the way a defense would
      -- (that counts as one kill for the progress mods); the heal timer no longer knows it, so the hit lands
      dummies[id] = nil
      pcall(forge.call, e, "Destroy")
      if alive(e) then
        local pc = ForgeNet and ForgeNet.localPC and ForgeNet.localPC()
        local pawn = pc and try(function() return pc:get("Pawn") end)
        local at = try(function() return e:get("Location") end, { x = 0, y = 0, z = 0 })
        pcall(forge.call, e, "TakeDamage", 100000000, pc, at, { x = 0, y = 0, z = 0 }, nil, nil, pawn, nil)
      end
      if alive(e) and (tonumber(try(function() return e:get("Health") end, 0)) or 0) > 0 then pcall(function() e:set("Health", 1) end) end
      n = n + 1
    end
    dummies[id] = nil
  end
  say(n .. " dummy(ies) removed")
  return n
end
forge.settings.onchange(MOD, function(key, new) if key == "enabled" and not new then bench = nil end end)

-- ------------------------------------------------------------------ console and menu
local function list(top)
  local snap, total = TowerLab.snapshot()
  forge.log(string.format("lab: %d defense(s) recorded, %d damage in all%s", #snap, floor(total), next(dummies) and (", " .. TowerLab.dummies() .. " dummies") or ""))
  for i = 1, math.min(#snap, top or 8) do
    local r = snap[i]
    forge.log(string.format("  %d. %s L%d  %.0f dps  %.1f/unit  %d total (%.0f%% of defenses%s)", i, r.name, r.lvl, r.dps, r.eff, floor(r.total), r.share * 100, r.ofTeam and string.format(", %.0f%% of the team", r.ofTeam * 100) or ""))
  end
end
forge.command("lab", function(args)
  local a, rest = tostring(args or ""):match("^%s*(%S*)%s*(.-)%s*$"); a = a:lower()
  if a == "" or a == "top" or a == "status" then return list()
  elseif a == "overlay" then S.set(MOD, "overlay", rest:lower() == "on" or (rest:lower() ~= "off" and not opt("overlay"))); forge.log("lab overlay " .. (opt("overlay") and "on" or "off"))
  elseif a == "on" then S.set(MOD, "enabled", true); forge.log("tower lab on")
  elseif a == "off" then S.set(MOD, "enabled", false); forge.log("tower lab off")
  elseif a == "reset" then TowerLab.reset(); forge.log("lab: measurements cleared")
  elseif a == "bench" then TowerLab.startBench(tonumber(rest))
  elseif a == "records" then
    local keys = {}; for k in pairs(records.best) do keys[#keys + 1] = k end; table.sort(keys)
    forge.log("lab records: " .. #keys)
    for _, k in ipairs(keys) do local r = records.best[k]; forge.log(string.format("  %s: %.1f dps, %.1f per unit (%d s)", k, r.dps, r.eff, r.secs)) end
  elseif a == "dummy" then
    local sub, kind = rest:match("^(%S*)%s*(%S*)$")
    if sub == "clear" or sub == "off" then TowerLab.clearDummies()
    else
      local n = tonumber(sub)
      TowerLab.spawnDummies(n or 3, (n and kind ~= "" and kind) or (not n and sub ~= "" and sub) or nil)
    end
  else forge.log("usage: lab [top|reset|bench [s]|records|overlay [on|off]|dummy [n] [kind]|dummy clear|on|off]") end
end)

local function onForgeMenu(fn) if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end end
onForgeMenu(function()
  local st = { n = 3 }
  ForgeMenu.page("Tower lab", function()
    local r = {
      { label = function() return "Overlay: " .. (opt("overlay") and "on" or "off") end, enter = function() S.set(MOD, "overlay", not opt("overlay")) end },
      { label = function() return "Dummies to place: " .. st.n end, left = function() st.n = math.max(1, st.n - 1) end, right = function() st.n = math.min(opt("dummy_max"), st.n + 1) end },
      { label = function() return "Place " .. st.n .. " dummies (" .. opt("dummy_kind") .. ")" end, enter = function() TowerLab.spawnDummies(st.n) end, hint = function() return "Host only. Targets with huge health that stand still" end },
      { label = function() return "Remove the dummies (" .. TowerLab.dummies() .. ")" end, enter = function() TowerLab.clearDummies() end },
      { label = function() return bench and "Benchmark running..." or ("Start a " .. opt("bench_seconds") .. " second benchmark") end, enter = function() if not bench then TowerLab.startBench() end end },
      { label = function() return "Clear measurements" end, enter = function() TowerLab.reset() end },
    }
    local snap = TowerLab.snapshot()
    for i = 1, math.min(#snap, 6) do
      local x = snap[i]
      r[#r + 1] = { label = function() return string.format("%s L%d: %.0f dps", x.name, x.lvl, x.dps) end, hint = function() return string.format("%.1f dps per defense unit, %d damage in all", x.eff, floor(x.total)) end }
    end
    return r
  end, { group = "Gameplay", info = "Defense statistics, benchmarks, dummies" })
end)

-- ------------------------------------------------------------------ overlay
local WHITE = { r = 1, g = 1, b = 1, a = 1 }
forge.after("DunDefViewportClient.PostRender", function(call)
  if not (opt("enabled") and opt("overlay")) or #rows == 0 then return end
  if ForgeMenu and ForgeMenu.isOpen and ForgeMenu.isOpen() then return end
  local cv = call:get("Canvas"); if not cv then return end
  local base = forge.call(cv, "GetNudgedScaleTo768", 0.5) or 1
  local sc = base * opt("scale")
  local x, y = opt("overlay_x") * base, opt("overlay_y") * base     -- (position does not move when the text size changes)
  forge.call(cv, "SetDrawColor", 245, 205, 100, 255); forge.call(cv, "SetPos", x, y)
  forge.call(cv, "DrawTextShadowed", "Tower lab (dps, per unit)", false, sc, sc, false, false, WHITE, -1, -1, -1, -1)
  y = y + 20 * sc
  forge.call(cv, "SetDrawColor", 215, 205, 170, 255)
  for i = 1, math.min(#rows, opt("rows")) do
    local r = rows[i]
    forge.call(cv, "SetPos", x, y)
    forge.call(cv, "DrawTextShadowed", string.format("%s L%d  %.0f  %.1f", r.name, r.lvl, r.dps, r.eff), false, sc, sc, false, false, WHITE, -1, -1, -1, -1)
    y = y + 19 * sc
  end
end)
