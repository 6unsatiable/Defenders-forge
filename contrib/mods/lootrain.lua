-- Loot rain: a short window in which items keep dropping around you, with a rarity table you set. Started by hand or every few waves. Console: rain [seconds] | rain stop | rain table | rain test [n] | rain status
-- Needs: loot (Loot.drop makes the items), forgenet (host only), optional forgeprogress (wave events for the automatic rain), forgemenu (page)
-- The items are made by the loot mod's own drop function, so they are real drops the game accepts (on the floor next to the hero, or straight into the item box). Loot.making is set
-- by it, so the progression mods do not count them as drops the game gave (no achievements or pity-timer progress from a rain). A rain is a timer that only exists while it runs; switching
-- the mod off, the console or the end of the level stops it. Host only (the game creates drops on the server). Status: tested in the game (docs/feature-matrix.md).
local S = forge.settings
local MOD = "lootrain"
local TIERS = { "junk", "common", "uncommon", "rare", "epic", "legendary" }
S.declare(MOD, {
  { key = "enabled", type = "bool", default = true, label = "Loot rain available", desc = "Off: the console command and the automatic rain do nothing", group = "General" },
  { key = "auto", type = "bool", default = false, label = "Rain automatically", desc = "A rain after every few cleared waves (host only)", group = "Automatic" },
  { key = "auto_every", type = "int", default = 5, min = 1, max = 20, step = 1, label = "Every this many waves", desc = "Counted from the first cleared wave of a level", group = "Automatic" },
  { key = "auto_chance", type = "int", default = 100, min = 5, max = 100, step = 5, label = "Chance on those waves (%)", desc = "Decided by the seeded generator", group = "Automatic" },
  { key = "duration", type = "int", default = 20, min = 5, max = 120, step = 5, label = "Rain length (seconds)", desc = "Time between the start and the last drop", group = "Rain" },
  { key = "rate", type = "number", default = 1.0, min = 0.25, max = 5, step = 0.25, label = "Drops per second", desc = "Each drop is one item", group = "Rain" },
  { key = "max_drops", type = "int", default = 40, min = 5, max = 200, step = 5, label = "Most drops in one rain", desc = "A hard limit, whatever the length and rate", group = "Rain" },
  { key = "to_floor", type = "bool", default = true, label = "Drop on the floor", desc = "Off: the items go straight into your item box", group = "Rain" },
  { key = "kind", type = "choice", default = "random", options = { "random", "weapon", "armor", "mask", "pet" }, label = "Item kind", desc = "random mixes weapons, armor, masks and pets", group = "Rain" },
  { key = "w_junk", type = "int", default = 30, min = 0, max = 100, step = 1, label = "Weight: junk", desc = "Relative chance, junk is about 60 rating", group = "Rarity table" },
  { key = "w_common", type = "int", default = 35, min = 0, max = 100, step = 1, label = "Weight: common", desc = "Relative chance", group = "Rarity table" },
  { key = "w_uncommon", type = "int", default = 20, min = 0, max = 100, step = 1, label = "Weight: uncommon", desc = "Relative chance", group = "Rarity table" },
  { key = "w_rare", type = "int", default = 10, min = 0, max = 100, step = 1, label = "Weight: rare", desc = "Relative chance", group = "Rarity table" },
  { key = "w_epic", type = "int", default = 4, min = 0, max = 100, step = 1, label = "Weight: epic", desc = "Relative chance", group = "Rarity table" },
  { key = "w_legendary", type = "int", default = 1, min = 0, max = 100, step = 1, label = "Weight: legendary", desc = "Relative chance", group = "Rarity table" },
  { key = "seed_shift", type = "int", default = 0, min = 0, max = 1000, step = 1, label = "Seed shift", desc = "Changes the order of rarities; the same shift gives the same rain", group = "Rarity table" },
  { key = "flash", type = "bool", default = true, label = "Show messages", desc = "Start and end of a rain", group = "General" },
}, { label = "Loot rain" })
local function opt(k) return S.get(MOD, k) end
local floor = math.floor
local function say(t) forge.log("RAIN: " .. t); if opt("flash") and ForgeMenu and ForgeMenu.flash then ForgeMenu.flash("Loot rain: " .. t) end end
local function isHost() return not ForgeNet or ForgeNet.isHost() end

LootRain = LootRain or {}
local function lcg(seed)
  local s = floor(seed) % 2147483647
  if s <= 0 then s = s + 2147483646 end
  return function(n) s = (s * 48271) % 2147483647; return (s % n) + 1 end
end

-- ------------------------------------------------------------------ the rarity table
function LootRain.table()
  local out, total = {}, 0
  for _, t in ipairs(TIERS) do local w = opt("w_" .. t); out[#out + 1] = { tier = t, weight = w }; total = total + w end
  for _, r in ipairs(out) do r.pct = total > 0 and r.weight * 100 / total or 0 end
  return out, total
end
-- one rarity from a generator `rnd(n)` (1..n)
function LootRain.pick(rnd)
  local tab, total = LootRain.table()
  if total <= 0 then return "common" end
  local r = rnd(total)
  for _, e in ipairs(tab) do r = r - e.weight; if r <= 0 then return e.tier end end
  return tab[#tab].tier
end

-- ------------------------------------------------------------------ the rain
local rain          -- { id, left (drops), t0, secs, rnd, counts = { tier = n }, made, fails, timer }
local events = 0
local totals = forge.recall("totals", nil) or {}
totals.rains = floor(tonumber(totals.rains) or 0); totals.drops = floor(tonumber(totals.drops) or 0); totals.best = tonumber(totals.best) or 0
local dirty = false
forge.every(2, function() if dirty then dirty = false; forge.store("totals", totals) end end)
function LootRain.active() return rain ~= nil end
function LootRain.stats() return rain, totals end

local function finish(why)
  if not rain then return end
  local r = rain; rain = nil
  pcall(forge.cancel, r.timer)
  local best, bestN = nil, 0
  for _, t in ipairs(TIERS) do if (r.counts[t] or 0) > 0 then best = t end end
  totals.rains = totals.rains + 1; totals.drops = totals.drops + r.made; dirty = true
  say(string.format("%s: %d item(s)%s", why or "over", r.made, best and (", best rarity " .. best) or ""))
  LootRain.last = r
end
local function dropOne()
  if not rain then return end
  if forge.time() - rain.t0 >= rain.secs or rain.made >= rain.left then return finish("the rain is over") end
  local tier = LootRain.pick(rain.rnd)
  local ok, made = pcall(Loot.drop, tier, opt("kind"), 1, opt("to_floor"))
  if ok and made and made > 0 then
    rain.made = rain.made + made; rain.counts[tier] = (rain.counts[tier] or 0) + made; rain.fails = 0
  else
    rain.fails = rain.fails + 1
    if rain.fails >= 3 then finish("stopped (no hero in a level, or the game would not make items)") end
  end
end
function LootRain.start(secs)
  if not opt("enabled") then return false, "loot rain is switched off in the settings" end
  if ForgeNet and not ForgeNet.hostOnly("Loot rain") then return false, "host only" end
  if not (Loot and Loot.drop) then return false, "the loot mod is not loaded (it makes the items)" end
  if rain then return false, "a rain is already falling (rain stop)" end
  secs = math.max(2, math.min(300, tonumber(secs) or opt("duration")))
  events = events + 1
  local interval = 1 / opt("rate")
  rain = { t0 = forge.time(), secs = secs, left = opt("max_drops"), made = 0, fails = 0, counts = {}, rnd = lcg(events * 7919 + opt("seed_shift") * 104729 + 3) }
  rain.timer = forge.every(interval, dropOne)
  say(string.format("it is raining loot for %d seconds (about %d items, up to %d)", secs, math.min(opt("max_drops"), floor(secs * opt("rate"))), opt("max_drops")))
  return true
end
function LootRain.stop() if rain then finish("stopped") return true end return false end
forge.settings.onchange(MOD, function(key, new) if (key == "enabled" and not new) and rain then finish("switched off") end end)
forge.after("DunDefGameReplicationInfo.PostBeginPlay", function() if rain then finish("the level changed") end end)

-- automatic rain: after every Nth cleared wave of a level
local cleared = 0
local function onProgress(ev, fn) if Progress then Progress.on(ev, fn, MOD) else ProgressLater = ProgressLater or {}; table.insert(ProgressLater, { ev, fn, MOD }) end end
onProgress("level", function() cleared = 0 end)
onProgress("wave", function()
  cleared = cleared + 1
  if not (opt("enabled") and opt("auto") and isHost()) or rain then return end
  if cleared % opt("auto_every") ~= 0 then return end
  local rnd = lcg(cleared * 6151 + events * 31 + opt("seed_shift") * 104729 + 9)
  if rnd(100) <= opt("auto_chance") then LootRain.start() end
end)

-- ------------------------------------------------------------------ console and menu
local function showTable()
  local tab, total = LootRain.table()
  local p = {}
  for _, e in ipairs(tab) do p[#p + 1] = string.format("%s %.1f%%", e.tier, e.pct) end
  forge.log("rain rarity table: " .. table.concat(p, ", ") .. (total <= 0 and "  (all weights are 0: every drop is common)" or ""))
end
forge.command("rain", function(args)
  local a, rest = tostring(args or ""):match("^%s*(%S*)%s*(.-)%s*$"); a = a:lower()
  if a == "" or a == "status" then
    if rain then forge.log(string.format("rain: falling, %d item(s) so far, %.0f s left", rain.made, math.max(0, rain.secs - (forge.time() - rain.t0)))) else forge.log(string.format("rain: none falling (%d rains, %d items in all); 'rain start' begins one", totals.rains, totals.drops)) end
  elseif a == "start" or tonumber(a) then
    local ok, why = LootRain.start(tonumber(a) or tonumber(rest))
    if not ok then forge.log("rain: " .. why) end
  elseif a == "stop" then if not LootRain.stop() then forge.log("rain: nothing is falling") end
  elseif a == "table" then showTable()
  elseif a == "test" then
    local n = math.max(10, math.min(100000, floor(tonumber(rest) or 1000)))
    local rnd, c = lcg(opt("seed_shift") * 104729 + 3), {}
    for _ = 1, n do local t = LootRain.pick(rnd); c[t] = (c[t] or 0) + 1 end
    local p = {}
    for _, t in ipairs(TIERS) do p[#p + 1] = string.format("%s %.1f%%", t, (c[t] or 0) * 100 / n) end
    forge.log(string.format("rain test (%d samples, no items made): %s", n, table.concat(p, ", ")))
  else forge.log("usage: rain [status|start [seconds]|<seconds>|stop|table|test [n]]") end
end)

local function onForgeMenu(fn) if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end end
onForgeMenu(function()
  ForgeMenu.page("Loot rain", function()
    local rows = {
      { label = function() return rain and "Stop the rain" or "Start a rain now" end, enter = function() if rain then LootRain.stop() else local ok, why = LootRain.start(); if not ok then forge.log("rain: " .. why) end end end,
        hint = function() return "Host only. " .. opt("duration") .. " s at " .. opt("rate") .. " drops per second" end },
      { label = function() return "Automatic rain: " .. (opt("auto") and "on" or "off") end, enter = function() S.set(MOD, "auto", not opt("auto")) end, hint = function() return "Every " .. opt("auto_every") .. " cleared waves" end },
      { label = function() return "Length: " .. opt("duration") .. " s" end, left = function() S.nudge(MOD, "duration", -1) end, right = function() S.nudge(MOD, "duration", 1) end },
      { label = function() return "Drops per second: " .. opt("rate") end, left = function() S.nudge(MOD, "rate", -1) end, right = function() S.nudge(MOD, "rate", 1) end },
      { label = function() return "Drop on the floor: " .. (opt("to_floor") and "yes" or "into the item box") end, enter = function() S.set(MOD, "to_floor", not opt("to_floor")) end },
      { header = "Rarity table (weights)", label = function() return "Rarity table (weights)" end },
    }
    for _, t in ipairs(TIERS) do
      rows[#rows + 1] = { label = function() return t .. ": " .. opt("w_" .. t) end, left = function() S.nudge(MOD, "w_" .. t, -1) end, right = function() S.nudge(MOD, "w_" .. t, 1) end,
        hint = function() for _, e in ipairs(LootRain.table()) do if e.tier == t then return string.format("%.1f%% of the drops", e.pct) end end return "" end }
    end
    return rows
  end, { group = "Gameplay", info = "Short bursts of item drops" })
end)
