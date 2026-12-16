-- Damage meter: damage, DPS (rolling window), kills and the biggest hit per player, a summary at the end of every wave and session totals.
--   On screen: a small overlay (position, size, opacity, columns and what it shows are all settings). Console: meter ...
--   Settings (Forge menu > Mod settings > Damage meter, or ForgeMods\settings.ini [damagemeter]).
--   Console:  meter | meter reset | meter show | meter hide | meter scope [wave|level|session] | meter report | meter perf | meter debug
--   Other mods:  DamageMeter.snapshot([scope])  DamageMeter.reset([scope])  DamageMeter.toggle()  DamageMeter.history()  DamageMeter.nextScope()
--   dashboard.lua publishes DamageMeter.snapshot() as "meter" in its live numbers.
DamageMeter = DamageMeter or {}
local S = forge.settings
local MOD = "damagemeter"
local WHITE = { r = 1, g = 1, b = 1, a = 1 }

S.declare(MOD, {
  { key = "enabled", type = "bool", default = true, label = "Count damage", desc = "Off: nothing is counted and no hooks do work" },
  { key = "show", type = "bool", default = true, label = "Show the meter on screen", desc = "Hotkey: see Key bindings" },
  { key = "scope", type = "choice", default = "wave", options = { "wave", "level", "session" }, label = "Show numbers for", desc = "This wave, this level or the whole play session" },
  { key = "window", type = "int", default = 10, min = 3, max = 30, step = 1, label = "DPS window (seconds)", desc = "DPS is the damage of the last N seconds" },
  { key = "rows", type = "int", default = 4, min = 1, max = 8, step = 1, label = "Players shown" },
  { key = "col_dps", type = "bool", default = true, label = "Column: DPS" },
  { key = "col_damage", type = "bool", default = true, label = "Column: damage" },
  { key = "col_kills", type = "bool", default = true, label = "Column: kills" },
  { key = "col_share", type = "bool", default = true, label = "Column: share of the team damage" },
  { key = "col_max", type = "bool", default = false, label = "Column: biggest hit" },
  { key = "col_avg", type = "bool", default = false, label = "Column: average DPS over the scope" },
  { key = "x", type = "int", default = 20, min = 0, max = 1000, step = 10, label = "Meter position: across", desc = "Pixels from the left (or right) edge of a 1024 wide screen" },
  { key = "y", type = "int", default = 330, min = 0, max = 740, step = 10, label = "Meter position: down" },
  { key = "anchor", type = "choice", default = "left", options = { "left", "right" }, label = "Meter anchored to", desc = "Which screen edge the position counts from" },
  { key = "scale", type = "number", default = 1.0, min = 0.5, max = 2.0, step = 0.1, label = "Meter size" },
  { key = "opacity", type = "int", default = 150, min = 0, max = 255, step = 15, label = "Meter background" },
  { key = "bars", type = "bool", default = true, label = "Share bars behind the rows" },
  { key = "theme", type = "choice", default = "menu", options = { "menu", "gold", "ocean", "crimson" }, label = "Colours", desc = "menu: the same theme as the Forge menu" },
  { key = "in_menu", type = "bool", default = false, label = "Keep showing while the Forge menu is open" },
  { key = "idle_hide", type = "int", default = 0, min = 0, max = 120, step = 5, label = "Hide when idle for (seconds, 0 = never)", desc = "Hide the meter this long after the last damage" },
  { key = "summary", type = "bool", default = true, label = "Wave summary screen", desc = "A panel with every player's wave at the end of the wave" },
  { key = "summary_seconds", type = "int", default = 12, min = 3, max = 60, step = 1, label = "Wave summary stays (seconds)" },
  { key = "summary_log", type = "bool", default = true, label = "Wave summary line in the log" },
  { key = "exact", type = "bool", default = true, label = "Ignore overkill", desc = "Count the health the enemy really lost, not the full hit" },
  { key = "pets", type = "choice", default = "fold", options = { "fold", "split", "off" }, label = "Pets and summoned allies", desc = "fold: counted for the owner (the Pets column shows their share); split: own row under the owner; off: not told apart" },
  { key = "col_pet", type = "bool", default = false, label = "Column: damage done by pets" },
  { key = "count_defenses", type = "bool", default = true, label = "Count towers and pets as 'Defenses'", desc = "Damage that cannot be traced to a player" },
  { key = "reset_level", type = "bool", default = false, label = "Reset the session totals on a new level" },
  { key = "trace", type = "bool", default = false, label = "Log how damage is attributed (debug)" },
}, { label = "Damage meter" })
local function opt(k) return S.get(MOD, k) end

-- ------------------------------------------------------------------ data
local SCOPES = { "wave", "level", "session" }
local players = {}            -- key -> { name, order, stats = { wave = {dmg,hits,kills,max}, level = ..., session = ... }, log = { {t, d} ... }, dps }
local plist = {}              -- keys in the order they were first seen
local inCombat, waveNo, waveStart, waveDur = false, 0, 0, 0
local combat = { wave = 0, level = 0, session = 0 }   -- seconds of combat in each scope
local history = {}            -- finished waves, newest last
local summary                 -- the panel being shown { t0, data }
local lastHit = 0
local lastHitBy = {}          -- enemy path -> player key (for kills without a killer)
local lastPet = {}            -- enemy id -> true when the hit that is being applied to it (or the last one) came from a pet
local allyTower = {}          -- id of a summoned ally (an enemy pawn or its controller that fights for a player) -> its DunDefTower_SummonEnemy
local petSwing = false        -- true while a melee familiar runs UpdateAttackSwing (its TakeDamage calls happen inside)
local hitPet = false          -- the hit between the TakeDamage hook and its after-hook is a pet's
local nLast = 0
local seenDead = {}
local perf = { calls = 0, t = 0, draws = 0, drawT = 0, maxDraw = 0 }

local function newStats() return { dmg = 0, hits = 0, kills = 0, max = 0, pdmg = 0, pkills = 0, pmax = 0, omax = 0 } end   -- p* = done by the owner's pets, omax = biggest non-pet hit
local function getPlayer(key, name)
  local p = players[key]
  if not p then
    p = { key = key, name = name or key, stats = { wave = newStats(), level = newStats(), session = newStats() }, log = {}, dps = 0, pdps = 0 }
    players[key] = p
    plist[#plist + 1] = key
  elseif name and name ~= "" then p.name = name end
  return p
end

-- who is this controller / pawn? Returns key, display name (nil if it is not a player)
local nameCache, keyCache, pcOwner = {}, {}, {}
local function className(o) local s = tostring(o); return s:match("^([%w_]+)'") or s end
local function alive(o) return o ~= nil and pcall(function() return o:path() end) end
-- identity of one object. Every enemy of a class (and every player's pawn / controller) has the SAME object path in the real game, so a path cannot
-- tell two goblins apart: it made every kill after the first one of its class vanish. The loader's obj:id() is the address (unique while the object lives).
local function oid(o)
  local ok, i = pcall(function() return o.id and o:id() end)
  if ok and i then return "#" .. tostring(i) end
  local ok2, p = pcall(function() return o:path() end)
  return ok2 and p or nil
end
local function pcName(pc)
  local ok, n = pcall(function() return pc:get("PlayerReplicationInfo"):get("PlayerName") end)
  n = ok and tostring(n or "") or ""
  if n == "" or n == "nil" or n:match("^Player %d*$") then   -- the game's default name: the hero's name says more
    local ok2, h = pcall(function() return pc:get("myHero"):get("HeroName") end)
    n = ok2 and tostring(h or "") or ""
  end
  if n == "" or n == "nil" then n = "Player" end
  return n
end
local function resolve(o, depth)
  if o == nil then return nil end
  depth = depth or 0
  local path = oid(o)
  if not path then return nil end
  local cached = keyCache[path]
  if cached ~= nil then return cached or nil, nameCache[cached or ""] end
  local cn = className(o)
  local key
  local stable = false      -- only controllers and hero pawns are remembered: a projectile's address can be reused by another object
  if cn:find("PlayerController", 1, true) then
    stable = true
    local nm = pcName(o)
    key = "pc:" .. nm      -- by name: the same player keeps one row across levels; a second controller with the same name gets its own row
    if pcOwner[key] and pcOwner[key] ~= path then key = key .. path end
    pcOwner[key] = pcOwner[key] or path
    nameCache[key] = nm
  elseif cn:find("^DunDefPlayer") then          -- a hero pawn: its controller
    stable = true
    local ok, c = pcall(function() return o:get("Controller") end)
    if ok and c then key = resolve(c, depth + 1) end
  elseif depth < 2 then                         -- a projectile, tower or pet: whoever owns / fired it
    for _, prop in ipairs({ "Instigator", "Owner", "InstigatorController", "CreatorHero", "MyCreator" }) do
      local ok, c = pcall(function() return o:get(prop) end)
      if ok and c and tostring(c) ~= tostring(o) then
        local k = resolve(c, depth + 1)
        if k and k ~= "defenses" then key = k; break end
      end
    end
  end
  if stable and key then keyCache[path] = key end
  return key, key and nameCache[key]
end
local enemyCache = {}
local function isEnemy(o)   -- an enemy (or an enemy's AI controller): only enemies have this property
  if o == nil then return false end
  local path = className(o)     -- the decision depends on the class only
  local c = enemyCache[path]
  if c ~= nil then return c end
  local r = pcall(function() return o:get("DifficultyHealthMultiplier") end)
  if not r then
    local ok, pawn = pcall(function() return o:get("Pawn") end)
    if ok and pawn then r = pcall(function() return pawn:get("DifficultyHealthMultiplier") end) end
  end
  enemyCache[path] = r and true or false
  return enemyCache[path]
end
-- Pets. A worn pet is NOT an actor: it is a HeroEquipment_Familiar* object attached to the hero (its mesh is a component of the hero pawn).
-- Projectile pets spawn a DunDefProjectile with bIsPetOwned = true (the enemy's own TakeDamage reads that flag from its WhatHitMe argument);
-- melee pets call TakeDamage from inside UpdateAttackSwing with the hero's controller as instigator.
local petCapable = {}           -- class name -> the class has the bIsPetOwned flag
local function petProjectile(o)
  if o == nil then return false end
  local cn = className(o)
  local c = petCapable[cn]
  if c == nil then c = pcall(function() return o:get("bIsPetOwned") end) and true or false; petCapable[cn] = c end
  if not c then return false end
  local ok, v = pcall(function() return o:get("bIsPetOwned") end)
  return ok and v == true
end
-- a summoned ally (Summoner hero's units, the "Summon Allies" familiar) is an enemy pawn on the players' side: its owner is its summoning tower's CreatorHero
local function allyOwner(o)
  local id = o ~= nil and oid(o)
  local tw = id and allyTower[id]
  if not tw then return nil end
  local ok, hero = pcall(function() return tw:get("CreatorHero") end)
  if not ok or not hero then return nil end
  return resolve(hero)
end
local function isPetHit(call)
  if petSwing then return true end
  local ok, wh = pcall(function() return call:get("WhatHitMe") end)
  if ok and petProjectile(wh) then return true end
  local ok2, ca = pcall(function() return call:get("DamageCauser") end)
  if ok2 and petProjectile(ca) then return true end
  if next(allyTower) then
    local ok3, ei = pcall(function() return call:get("EventInstigator") end)
    if allyOwner(ca) or allyOwner(ei) then return true end
  end
  return false
end
local function attribute(inst, causer)
  local key = resolve(inst)
  if not key then key = resolve(causer) end
  if key then return key, nameCache[key] end
  if opt("pets") ~= "off" then
    key = allyOwner(causer) or allyOwner(inst)
    if key then return key, nameCache[key] end
  end
  if isEnemy(causer) or isEnemy(inst) then return nil end      -- enemies hurting each other
  if opt("count_defenses") then nameCache["defenses"] = "Defenses"; return "defenses", "Defenses" end
  return nil
end

local function addTo(p, what, amount, pet)
  for _, sc in ipairs(SCOPES) do
    local st = p.stats[sc]
    if what == "dmg" then
      st.dmg = st.dmg + amount; st.hits = st.hits + 1; if amount > st.max then st.max = amount end
      if pet then st.pdmg = st.pdmg + amount; if amount > st.pmax then st.pmax = amount end
      elseif amount > st.omax then st.omax = amount end
    else
      st.kills = st.kills + 1
      if pet then st.pkills = st.pkills + 1 end
    end
  end
end

local function logHit(p, t, d, pet)
  local log = p.log
  local last = log[#log]
  if last and t - last[1] < 0.25 and (last[3] or false) == (pet or false) then last[2] = last[2] + d
  else log[#log + 1] = { t, d, pet or false } end
end

-- ------------------------------------------------------------------ hooks
local hpBefore
-- melee familiars hit from inside UpdateAttackSwing (bare name: the base class and CDT7's Melee_TowerScaling both have one)
forge.hook("UpdateAttackSwing", function() petSwing = true end)
forge.after("UpdateAttackSwing", function() petSwing = false end)
forge.hook("DunDefEnemy.TakeDamage", function(call)
  hpBefore, hitPet = nil, false
  if not opt("enabled") then return end
  -- DunDefEnemy.Died runs INSIDE TakeDamage, before the after-hook below: the flag for a killing blow has to be written here
  if opt("pets") ~= "off" then
    hitPet = isPetHit(call)
    local id = oid(call:self())
    if id then lastPet[id] = hitPet or nil end
  end
  if not opt("exact") then return end
  local ok, hp = pcall(function() return call:self():get("Health") end)
  hpBefore = ok and tonumber(hp) or nil
end)
forge.after("DunDefEnemy.TakeDamage", function(call)
  if not opt("enabled") then return end
  local t0 = forge.time()
  local amount = tonumber(call:get("DamageAmount")) or 0
  if hpBefore then
    local ok, hp = pcall(function() return call:self():get("Health") end)
    hp = ok and tonumber(hp)
    if hpBefore <= 0 then amount = 0                                                          -- already dead: not a hit
    elseif hp then
      local left = hpBefore - math.max(hp, 0)                                                 -- (health goes negative on a kill)
      if left >= 0 and left < amount then amount = left end                                                 -- overkill: only what the enemy had left
    end
  end
  hpBefore = nil
  local pet = hitPet
  hitPet = false
  if amount <= 0 then return end
  local inst, causer = call:get("EventInstigator"), call:get("DamageCauser")
  local key, name = attribute(inst, causer)
  if key == "defenses" or opt("pets") == "off" then pet = false end
  if opt("trace") and nLast < 25 then
    nLast = nLast + 1
    local okw, wh = pcall(function() return call:get("WhatHitMe") end)
    forge.log(string.format("damagemeter: %d damage, instigator %s, causer %s, whatHitMe %s -> %s%s", amount, tostring(inst), tostring(causer), okw and tostring(wh) or "?", tostring(key), pet and " [pet]" or ""))
  end
  if not key then return end
  local p = getPlayer(key, name)
  addTo(p, "dmg", amount, pet)
  logHit(p, t0, amount, pet)
  lastHit = t0
  local path = oid(call:self())
  if path then lastHitBy[path] = key end
  perf.calls = perf.calls + 1
  perf.t = perf.t + (forge.time() - t0)
end)

-- a new enemy may sit at the address of a dead one: forget what we knew about that address
forge.after("DunDefEnemy.PostBeginPlay", function(call)
  local p = oid(call:self())
  if p then seenDead[p] = nil; lastHitBy[p] = nil; lastPet[p] = nil; allyTower[p] = nil end
end)

-- summoned allies (the Summoner hero's units, the "Summon Allies" familiar): the tower DunDefTower_SummonEnemy owns the enemy pawn and its controller
forge.after("DunDefTower_SummonEnemy.SpawnMyEnemy", function(call)
  if not opt("enabled") or opt("pets") == "off" then return end
  local tw = call:self()
  for _, prop in ipairs({ "myEnemyReference", "myEnemyControllerReference" }) do
    local ok, e = pcall(function() return tw:get(prop) end)
    local id = ok and e and oid(e)
    if id then allyTower[id] = tw end
  end
end)

forge.after("DunDefEnemy.Died", function(call)
  if not opt("enabled") then return end
  local self = call:self()
  local path = oid(self)
  if not path then return end
  if seenDead[path] then return end
  seenDead[path] = true
  local key, name = resolve(call:get("Killer"))
  key = key or lastHitBy[path]
  lastHitBy[path] = nil
  local pet = lastPet[path] and opt("pets") ~= "off"      -- written by the TakeDamage hook of the blow that is killing it
  lastPet[path] = nil
  if not key then return end                      -- killed by something we never saw hit it (fall, wave end): nobody's kill
  addTo(getPlayer(key, name), "kills", nil, pet and key ~= "defenses")
end)

local function resetScope(sc)
  for _, p in pairs(players) do
    p.stats[sc] = newStats()
    if sc == "session" then p.log = {}; p.dps = 0; p.pdps = 0 end
  end
  combat[sc] = 0
end
function DamageMeter.reset(sc)
  if sc == nil or sc == "all" then for _, s in ipairs(SCOPES) do resetScope(s) end; history = {}; summary = nil
  else resetScope(sc) end
  for _, p in pairs(players) do p.log = {}; p.dps = 0; p.pdps = 0 end
end

local function gri() return forge.all("DunDefGameReplicationInfo")[1] end
local function waveNumber()
  local g = gri()
  local ok, w = pcall(function() return g and g:get("WaveNumber") end)
  return ok and tonumber(w) or 0
end

-- split: a player with pet damage becomes two rows, "Name" (own damage) and "Name (pet)"; the rows are plain copies, the stored numbers never change
local function sortedPlayers(sc, split)
  if split == nil then split = opt("pets") == "split" end
  local list = {}
  for _, key in ipairs(plist) do
    local p = players[key]
    local st = p.stats[sc]
    if split and (st.pdmg > 0 or st.pkills > 0) then
      local own = { dmg = st.dmg - st.pdmg, hits = st.hits, kills = st.kills - st.pkills, max = st.omax, pdmg = 0, pkills = 0, pmax = 0, omax = st.omax }
      local pet = { dmg = st.pdmg, hits = 0, kills = st.pkills, max = st.pmax, pdmg = st.pdmg, pkills = st.pkills, pmax = st.pmax, omax = 0 }
      if own.dmg > 0 or own.kills > 0 then list[#list + 1] = { key = key, name = p.name, stats = { [sc] = own }, dps = math.max(0, p.dps - p.pdps), pet = false } end
      list[#list + 1] = { key = key, name = string.sub(p.name, 1, 6) .. " (pet)", stats = { [sc] = pet }, dps = p.pdps, pet = true }
    elseif st.dmg > 0 or st.kills > 0 then list[#list + 1] = p end
  end
  table.sort(list, function(a, b) return a.stats[sc].dmg > b.stats[sc].dmg end)
  return list
end
local function teamTotal(sc) local n = 0; for _, p in pairs(players) do n = n + p.stats[sc].dmg end return n end

local function buildSummary()
  local list = sortedPlayers("wave", false)
  local total = teamTotal("wave")
  local dur = math.max(1, waveDur)
  local s = { wave = waveNo, duration = math.floor(dur * 10) / 10, total = total, dps = math.floor(total / dur), players = {} }
  for _, p in ipairs(list) do
    local st = p.stats.wave
    s.players[#s.players + 1] = { name = p.name, dmg = st.dmg, kills = st.kills, max = st.max, dps = math.floor(st.dmg / dur), pet = st.pdmg, petKills = st.pkills, share = total > 0 and math.floor(st.dmg * 1000 / total) / 10 or 0 }
  end
  return s
end

forge.after("DunDefGameReplicationInfo.BeganCombatPhase", function()
  inCombat = true
  waveNo = waveNumber()
  waveStart = forge.time()
  waveDur = 0
  resetScope("wave")
  for _, p in pairs(players) do p.log = {} end
  seenDead = {}
  lastHitBy = {}
  lastPet, allyTower, petSwing = {}, {}, false
  keyCache, enemyCache, pcOwner = {}, {}, {}
  petCapable = {}
  summary = nil
end)
forge.after("DunDefGameReplicationInfo.EndedCombatPhase", function()
  if not inCombat then return end
  inCombat = false
  waveDur = forge.time() - waveStart
  local s = buildSummary()
  if s.total > 0 or #s.players > 0 then
    history[#history + 1] = s
    if #history > 40 then table.remove(history, 1) end
    if opt("summary") then summary = { t0 = forge.time(), data = s } end
    if opt("summary_log") then
      local parts = {}
      for _, p in ipairs(s.players) do parts[#parts + 1] = string.format("%s %d (%d%%, %d kills%s)", p.name, p.dmg, math.floor(p.share + 0.5), p.kills, p.pet > 0 and (", pets " .. p.pet) or "") end
      forge.log(string.format("[damagemeter] Wave %d: %d damage in %.0fs (%d dps) | %s", s.wave, s.total, s.duration, s.dps, table.concat(parts, " | ")))
    end
  end
  for _, p in pairs(players) do p.dps = 0; p.pdps = 0; p.log = {} end
end)
forge.after("DunDefGameReplicationInfo.PostBeginPlay", function()
  -- a new level: the old controllers are gone
  keyCache, nameCache, seenDead, lastHitBy, enemyCache, pcOwner = {}, {}, {}, {}, {}, {}
  lastPet, allyTower, petSwing, petCapable = {}, {}, false, {}
  inCombat = false
  resetScope("level")
  resetScope("wave")
  if opt("reset_level") then resetScope("session") end
  for _, p in pairs(players) do p.log = {}; p.dps = 0; p.pdps = 0 end
  summary = nil
end)

-- DPS (rolling window) four times a second, combat time
local acc = 0
forge.tick(function(dt)
  if inCombat and dt and dt > 0 and dt < 1 then
    combat.wave = combat.wave + dt; combat.level = combat.level + dt; combat.session = combat.session + dt
    waveDur = forge.time() - waveStart
  end
  acc = acc + (dt or 0)
  if acc < 0.25 then return end
  acc = 0
  local now, w = forge.time(), opt("window")
  for _, p in pairs(players) do
    local log, keep, sum, psum = p.log, {}, 0, 0
    for _, e in ipairs(log) do if now - e[1] <= w then keep[#keep + 1] = e; sum = sum + e[2]; if e[3] then psum = psum + e[2] end end end
    p.log = keep
    local oldest = keep[1] and keep[1][1] or now
    local span = math.max(1, math.min(w, now - oldest))
    p.dps = sum / span
    p.pdps = psum / span
  end
end)

-- ------------------------------------------------------------------ queries
local function scopeLabel(sc) return sc == "wave" and (waveNo > 0 and ("Wave " .. waveNo) or "Wave") or sc == "level" and "Level" or "Session" end
-- Rows are one per player with the pets folded in (pet = the part done by pets). snapshot(scope, true) gives the split rows the overlay shows in "split" mode.
function DamageMeter.snapshot(scopeOverride, split)
  local sc = scopeOverride or opt("scope")
  local total = teamTotal(sc)
  local snap = { scope = sc, wave = waveNo, combat = inCombat, total = total, dps = 0, players = {} }
  for _, p in ipairs(sortedPlayers(sc, split == true)) do
    local st = p.stats[sc]
    snap.dps = snap.dps + p.dps
    snap.players[#snap.players + 1] = { name = p.name, pet = st.pdmg, petKills = st.pkills, isPet = p.pet or false, dmg = st.dmg, dps = math.floor(p.dps), kills = st.kills, max = st.max, share = total > 0 and math.floor(st.dmg * 1000 / total) / 10 or 0 }
  end
  snap.dps = math.floor(snap.dps)
  return snap
end
function DamageMeter.history() return history end
function DamageMeter.toggle() return S.set(MOD, "show", not opt("show")) end
function DamageMeter.nextScope()
  local cur = opt("scope")
  for i, sc in ipairs(SCOPES) do if sc == cur then cur = SCOPES[i % #SCOPES + 1]; break end end
  return S.set(MOD, "scope", cur)
end
function DamageMeter.perf() return perf end

forge.command("meter", function(args)
  local a = tostring(args or ""):lower():gsub("^%s+", ""):gsub("%s+$", "")
  local cmd, rest = a:match("^(%S*)%s*(.*)$")
  if cmd == "reset" then DamageMeter.reset(rest ~= "" and rest or nil); forge.log("damage meter reset")
  elseif cmd == "show" then S.set(MOD, "show", true)
  elseif cmd == "hide" then S.set(MOD, "show", false)
  elseif cmd == "scope" then if rest ~= "" then S.set(MOD, "scope", rest) else DamageMeter.nextScope() end forge.log("meter scope: " .. opt("scope"))
  elseif cmd == "perf" and rest == "reset" then for k in pairs(perf) do perf[k] = 0 end forge.log("damagemeter: perf counters reset")
  elseif cmd == "perf" then
    forge.log(string.format("damagemeter: %d hits counted, %.3f ms per hit; %d frames drawn, %.3f ms per frame, worst %.3f ms", perf.calls, perf.calls > 0 and perf.t / perf.calls * 1000 or 0,
      perf.draws, perf.draws > 0 and perf.drawT / perf.draws * 1000 or 0, perf.maxDraw * 1000))
  elseif cmd == "debug" then S.set(MOD, "trace", not opt("trace")); nLast = 0; forge.log("meter trace " .. tostring(opt("trace")))
  else
    for _, sc in ipairs(SCOPES) do
      local total = teamTotal(sc)
      local parts = {}
      for _, p in ipairs(sortedPlayers(sc, false)) do local st = p.stats[sc]; parts[#parts + 1] = string.format("%s %d dmg %d kills (max %d)%s", p.name, st.dmg, st.kills, st.max, st.pdmg > 0 and string.format(" [pets %d dmg %d kills]", st.pdmg, st.pkills) or "") end
      forge.log(string.format("[meter %s] total %d | %s", sc, total, #parts > 0 and table.concat(parts, " | ") or "nothing yet"))
    end
  end
end)

-- ------------------------------------------------------------------ drawing
local FALLBACK = { bg = {12,10,8}, accent = {230,190,90}, title = {245,205,100}, text = {215,205,170}, textSel = {255,240,190}, hint = {200,190,150}, selbg = {120,85,20} }
local function theme()
  local n = opt("theme")
  if ForgeMenu then
    if n == "menu" and ForgeMenu.theme then return ForgeMenu.theme() end
    if ForgeMenu.themeByName then local t = ForgeMenu.themeByName(n); if t then return t end end
    if ForgeMenu.theme then return ForgeMenu.theme() end
  end
  return FALLBACK
end
local floor = math.floor
local function rect(cv, tex, x, y, w, h, c, a)
  forge.call(cv, "SetDrawColor", floor(c[1]), floor(c[2]), floor(c[3]), floor(a or 255)); forge.call(cv, "SetPos", x, y)
  forge.call(cv, "DrawTile", tex, w, h, 0, 0, tex:get("SizeX"), tex:get("SizeY"))
end
local function text(cv, s, x, y, scale, c)
  forge.call(cv, "SetDrawColor", floor(c[1]), floor(c[2]), floor(c[3]), 255); forge.call(cv, "SetPos", x, y)
  forge.call(cv, "DrawTextShadowed", s, false, scale, scale, false, false, WHITE, -1, -1, -1, -1)
end
local function fmt(n)
  n = tonumber(n) or 0
  if n >= 1e9 then return string.format("%.2fB", n / 1e9) elseif n >= 1e6 then return string.format("%.2fM", n / 1e6) elseif n >= 1e4 then return string.format("%.1fK", n / 1e3) end
  return tostring(math.floor(n + 0.5))
end
DamageMeter.fmt = fmt

local COLS = {
  { "col_dps", "DPS", 58, function(p, st) return fmt(p.dps) end },
  { "col_damage", "Damage", 66, function(p, st) return fmt(st.dmg) end },
  { "col_kills", "Kills", 44, function(p, st) return tostring(st.kills) end },
  { "col_share", "%", 42, function(p, st, total) return total > 0 and string.format("%d%%", math.floor(st.dmg * 100 / total + 0.5)) or "-" end },
  { "col_pet", "Pets", 56, function(p, st) return (st.pdmg or 0) > 0 and fmt(st.pdmg) or "-" end },
  { "col_max", "Max hit", 60, function(p, st) return fmt(st.max) end },
  { "col_avg", "Avg", 54, function(p, st, total, sc) local d = combat[sc]; return d > 1 and fmt(st.dmg / d) or "-" end },
}

local function drawMeter(cv, tex, sc, T)
  local scope = opt("scope")
  local list = sortedPlayers(scope)
  local idle = opt("idle_hide")
  if #list == 0 and not inCombat then return end
  if idle > 0 and not inCombat and forge.time() - lastHit > idle then return end
  local cols = {}
  for _, c in ipairs(COLS) do if opt(c[1]) then cols[#cols + 1] = c end end
  local nameW, rowH = 96, 19
  local width = 14 + nameW
  for _, c in ipairs(cols) do width = width + c[3] end
  local n = math.min(#list, opt("rows"))
  local total = teamTotal(scope)
  local s = sc * opt("scale")
  local x = opt("x") * sc
  local cw = cv:get("SizeX") or 1024
  if opt("anchor") == "right" then x = cw - x - width * s end
  local y = opt("y") * sc
  local height = (rowH * (n + 2) + 8) * s
  rect(cv, tex, x - 6 * s, y - 4 * s, (width + 12) * s, height, T.bg, opt("opacity"))
  rect(cv, tex, x - 6 * s, y - 4 * s, (width + 12) * s, 2 * s, T.accent)
  local head = scopeLabel(scope) .. (inCombat and "" or "  (idle)")
  text(cv, head, x, y, s * 0.7, T.title)
  local cx = x + (nameW + 14) * s
  for _, c in ipairs(cols) do text(cv, c[2], cx, y, s * 0.6, T.hint); cx = cx + c[3] * s end
  local top = list[1] and list[1].stats[scope].dmg or 0
  for i = 1, n do
    local p = list[i]
    local st = p.stats[scope]
    local ry = y + (rowH * i + 4) * s
    if opt("bars") and top > 0 then rect(cv, tex, x - 2 * s, ry, (width + 4) * s * (st.dmg / top), (rowH - 3) * s, T.selbg, 170) end
    text(cv, string.sub(p.name, 1, 12), x, ry, s * 0.7, T.textSel)
    local px = x + (nameW + 14) * s
    for _, c in ipairs(cols) do text(cv, c[4](p, st, total, scope), px, ry, s * 0.7, T.text); px = px + c[3] * s end
  end
  local ty = y + (rowH * (n + 1) + 4) * s
  text(cv, string.format("Team %s  %s dps", fmt(total), fmt(DamageMeter.snapshot().dps)), x, ty, s * 0.6, T.hint)
end

local function drawSummary(cv, tex, sc, T)
  local sm = summary
  local life = opt("summary_seconds")
  local age = forge.time() - sm.t0
  if age > life then summary = nil; return end
  local d = sm.data
  local cw, ch = cv:get("SizeX") or 1024, cv:get("SizeY") or 768
  local fade = age > life - 1.5 and math.max(0, (life - age) / 1.5) or 1
  local rows = math.min(#d.players, 8)
  local w, h = 400 * sc, (62 + rows * 22) * sc
  local x, y = (cw - w) / 2, ch * 0.18
  rect(cv, tex, x, y, w, h, T.bg, math.floor(210 * fade))
  rect(cv, tex, x, y, w, 3 * sc, T.accent, math.floor(255 * fade))
  text(cv, string.format("Wave %d complete   %s damage in %ds   (%s dps)", d.wave, fmt(d.total), math.floor(d.duration + 0.5), fmt(d.dps)), x + 14 * sc, y + 8 * sc, sc * 0.75, T.title)
  text(cv, "Player", x + 14 * sc, y + 32 * sc, sc * 0.6, T.hint)
  text(cv, "Damage", x + 170 * sc, y + 32 * sc, sc * 0.6, T.hint)
  text(cv, "DPS", x + 250 * sc, y + 32 * sc, sc * 0.6, T.hint)
  text(cv, "Kills", x + 312 * sc, y + 32 * sc, sc * 0.6, T.hint)
  text(cv, "%", x + 362 * sc, y + 32 * sc, sc * 0.6, T.hint)
  local top = d.players[1] and d.players[1].dmg or 0
  for i = 1, rows do
    local p = d.players[i]
    local ry = y + (50 + (i - 1) * 22) * sc
    if top > 0 then rect(cv, tex, x + 8 * sc, ry, (w - 16 * sc) * (p.dmg / top), 19 * sc, T.selbg, math.floor(160 * fade)) end
    text(cv, string.sub(p.name, 1, 16), x + 14 * sc, ry + 1 * sc, sc * 0.75, T.textSel)
    text(cv, fmt(p.dmg), x + 170 * sc, ry + 1 * sc, sc * 0.75, T.text)
    text(cv, fmt(p.dps), x + 250 * sc, ry + 1 * sc, sc * 0.75, T.text)
    text(cv, tostring(p.kills), x + 312 * sc, ry + 1 * sc, sc * 0.75, T.text)
    text(cv, string.format("%d", math.floor(p.share + 0.5)), x + 362 * sc, ry + 1 * sc, sc * 0.75, T.text)
  end
end

local drawErr = 0
forge.after("DunDefViewportClient.PostRender", function(call)
  if not opt("enabled") then return end
  local showMeter = opt("show")
  if not showMeter and not summary then return end
  local menuOpen = ForgeMenu and ForgeMenu.isOpen and ForgeMenu.isOpen()
  if menuOpen and not opt("in_menu") then return end
  if not showMeter and not (summary and opt("summary")) then return end
  local t0 = forge.time()
  local cv = call:get("Canvas")
  if not cv then return end
  local tex = cv:get("DefaultTexture")
  if not tex then return end
  local sc = forge.call(cv, "GetNudgedScaleTo768", 0.5) or 1
  local T = theme()
  local ok, err = pcall(function()
    if showMeter then drawMeter(cv, tex, sc, T) end
    if summary and opt("summary") then drawSummary(cv, tex, sc, T) end
  end)
  if not ok and drawErr < 5 then drawErr = drawErr + 1; forge.log("damagemeter draw error: " .. tostring(err)) end
  local dt = forge.time() - t0
  perf.draws = perf.draws + 1; perf.drawT = perf.drawT + dt
  if dt > perf.maxDraw then perf.maxDraw = dt end
end)
