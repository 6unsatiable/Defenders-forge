-- Bounty board: a daily and a weekly board of small hunting goals with fixed rewards (perk points, titles). Console: bounty | bounty today|week | bounty preview <YYYYMMDD> | bounty reset confirm
-- Needs: forgeprogress (run events), optional perks (points), achievements (titles), forgemenu (page), forgenet (host helpers)
-- The boards are a pure function of the date (a small seeded generator, never math.random), so every player on the same day sees the same board.
-- It only reads what happens (kills, waves, defenses, deaths) and pays out rewards: it never changes the game, so there is nothing to restore and
-- on a multiplayer client nothing is counted yet (forgeprogress sees no combat there; checked in the game). Status: tested in the game (docs/feature-matrix.md).
local S = forge.settings
local MOD = "bounties"
S.declare(MOD, {
  { key = "enabled", type = "bool", default = true, label = "Bounty board on", desc = "Off: nothing is counted and nothing is paid (progress is kept)", group = "General" },
  { key = "daily_size", type = "int", default = 3, min = 1, max = 6, step = 1, label = "Daily bounties", desc = "How many goals the daily board has", group = "Board" },
  { key = "weekly_size", type = "int", default = 2, min = 0, max = 4, step = 1, label = "Weekly bounties (0 = no weekly board)", desc = "How many goals the weekly board has", group = "Board" },
  { key = "target_scale", type = "number", default = 1.0, min = 0.5, max = 3, step = 0.25, label = "Goal size x", desc = "Scales every kill and wave target (speed targets get longer instead)", group = "Board" },
  { key = "seed_shift", type = "int", default = 0, min = 0, max = 1000, step = 1, label = "Seed shift", desc = "Friends can agree on a number to get a private board", group = "Board" },
  { key = "points", type = "int", default = 2, min = 0, max = 10, step = 1, label = "Perk points per daily bounty", desc = "Weekly bounties pay three times this (needs the perks mod)", group = "Rewards" },
  { key = "title_week", type = "bool", default = true, label = "Weekly board pays a title", desc = "The last weekly bounty also gives a title (needs the achievements mod)", group = "Rewards" },
  { key = "flash", type = "bool", default = true, label = "Show messages", desc = "A short message when a bounty is done", group = "General" },
  { key = "hud", type = "bool", default = true, label = "Tracker on screen", desc = "A small list of today's bounties and progress", group = "HUD" },
  { key = "hud_x", type = "int", default = 20, min = 0, max = 1100, step = 10, label = "Tracker: across", desc = "Distance from the left edge", group = "HUD" },
  { key = "hud_y", type = "int", default = 405, min = 0, max = 740, step = 10, label = "Tracker: down", desc = "Distance from the top edge", group = "HUD" },
  { key = "hud_scale", type = "number", default = 0.9, min = 0.5, max = 2, step = 0.1, label = "Tracker: size", desc = "Text size of the tracker", group = "HUD" },
}, { label = "Bounty board" })
local function opt(k) return S.get(MOD, k) end
local floor = math.floor
local function try(f, d) local ok, v = pcall(f); if ok and v ~= nil then return v end return d end
local function say(t) forge.log("BOUNTY: " .. t); if opt("flash") and ForgeMenu and ForgeMenu.flash then ForgeMenu.flash(t) end end

Bounties = Bounties or {}

-- ------------------------------------------------------------------ the boards (pure functions of the key)
local TYPES = { "Goblin", "Orc", "Kobold", "Ogre", "DarkElf", "Skeleton", "Wyvern" }
local TITLES = { "Bounty Hunter", "Mark Breaker", "Warrant Server", "Contract Closer", "Ledger Keeper", "Trophy Taker", "Tracker of the Deep", "Quarry Bane" }
local KINDS = { "hunt", "boss", "bare", "flawless", "swift", "tide" }
local function lcg(seed)
  local s = floor(seed) % 2147483647
  if s <= 0 then s = s + 2147483646 end
  return function(n) s = (s * 48271) % 2147483647; return (s % n) + 1 end
end
local function dayNumber(t)
  local d = os.date("*t", t or os.time())
  return floor(os.time({ year = d.year, month = d.month, day = d.day, hour = 12 }) / 86400)
end
local function weekNumber(t) return floor((dayNumber(t) + 3) / 7) end
local function dailyKey(t) return tonumber(os.date("%Y%m%d", t or os.time())) end
function Bounties.dailyKey(t) return dailyKey(t) end
function Bounties.weeklyKey(t) return weekNumber(t) end

-- ranges { daily min, max, weekly min, max }; swift counts DOWN (seconds)
local RANGE = { hunt = { 20, 55, 120, 300 }, boss = { 1, 2, 4, 8 }, bare = { 3, 5, 8, 12 }, flawless = { 4, 7, 10, 16 }, swift = { 45, 90, 30, 60 }, tide = { 8, 14, 16, 26 } }

-- one board: list of { id, kind, type, target, points, title }
function Bounties.generate(period, key, size, shift, scale, points, withTitle)
  size = size or (period == "weekly" and opt("weekly_size") or opt("daily_size"))
  shift = shift or opt("seed_shift"); scale = scale or opt("target_scale"); points = points or opt("points")
  if withTitle == nil then withTitle = opt("title_week") end
  local weekly = period == "weekly"
  local rnd = lcg(key * (weekly and 6151 or 12289) + shift * 1000003 + (weekly and 11 or 5))
  local pool = {}
  for i, k in ipairs(KINDS) do pool[i] = k end
  local board = {}
  for n = 1, size do
    if #pool == 0 then for i, k in ipairs(KINDS) do pool[i] = k end end
    local kind = table.remove(pool, rnd(#pool))
    local r = RANGE[kind]
    local lo, hi = weekly and r[3] or r[1], weekly and r[4] or r[2]
    local target = lo + rnd(hi - lo + 1) - 1
    if kind == "swift" then target = floor(target * scale + 0.5)
    elseif kind ~= "boss" or scale > 1 then target = math.max(1, floor(target * scale + 0.5)) end
    local b = { id = (weekly and "W" or "D") .. key .. "-" .. n, kind = kind, target = target, points = points * (weekly and 3 or 1) }
    if kind == "hunt" then
      b.type = TYPES[rnd(#TYPES)]
    end
    b.id = b.id .. "-" .. kind .. (b.type or "")     -- (another goal in the same slot, after a settings change, starts from nothing)
    board[#board + 1] = b
  end
  if weekly and withTitle and #board > 0 then board[#board].title = TITLES[rnd(#TITLES)] end
  return board
end
local TEXT = {
  hunt = function(b) return string.format("Hunt %d %s", b.target, b.type) end,
  boss = function(b) return string.format("Kill %d boss%s", b.target, b.target == 1 and "" or "es") end,
  bare = function(b) return string.format("Clear %d waves in one run without building a defense", b.target) end,
  flawless = function(b) return string.format("Clear %d waves in one run without a hero death", b.target) end,
  swift = function(b) return string.format("Clear a wave (2 or later) in under %d seconds", b.target) end,
  tide = function(b) return string.format("Reach wave %d in one run", b.target) end,
}
function Bounties.text(b) return (TEXT[b.kind] or function() return b.kind end)(b) end

-- ------------------------------------------------------------------ state (written from a timer: see MODDING.md "store")
local state = forge.recall("state", nil) or {}
state.day = type(state.day) == "table" and state.day or {}
state.week = type(state.week) == "table" and state.week or {}
state.done = type(state.done) == "table" and state.done or {}      -- id -> true (kept so a finished bounty is never paid twice)
state.total = floor(tonumber(state.total) or 0)
state.points = floor(tonumber(state.points) or 0)
local dirty = false
local function touch() dirty = true end
forge.every(1, function() if dirty then dirty = false; forge.store("state", state) end end)

local boards = {}   -- cache: "daily" / "weekly" -> { key, list }; cleared when a setting changes or the date rolls over
local function board(period)
  if period == "weekly" and opt("weekly_size") <= 0 then return {} end
  local c = boards[period]
  if not c then
    local key = period == "weekly" and weekNumber() or dailyKey()
    c = { key = key, list = Bounties.generate(period, key) }
    boards[period] = c
    local slot = period == "weekly" and state.week or state.day
    if slot.key ~= key then for k in pairs(slot) do slot[k] = nil end slot.key = key; touch() end
    slot.prog = slot.prog or {}
  end
  return c.list
end
S.onchange(MOD, function() boards = {} end)
forge.every(30, function()
  local d, w = dailyKey(), weekNumber()
  if (boards.daily and boards.daily.key ~= d) or (boards.weekly and boards.weekly.key ~= w) then boards = {} end
end)
local function slotOf(b) return b.id:sub(1, 1) == "W" and state.week or state.day end
function Bounties.board(period) return board(period) end
function Bounties.progressOf(b) local p = (slotOf(b).prog or {})[b.id] or 0; return p end
function Bounties.isDone(b) return state.done[b.id] == true end
function Bounties.state() return state end

-- ------------------------------------------------------------------ progress and payment
local function finish(b)
  if state.done[b.id] then return end
  state.done[b.id] = true; state.total = state.total + 1; touch()
  local parts = {}
  -- one payment per slot of a day / week: switching the seed for a fresh board does not pay a second time
  local slot = slotOf(b); slot.paid = slot.paid or {}
  local n = b.id:match("^%a%d+%-(%d+)")
  if n and slot.paid[n] then say("done: " .. Bounties.text(b) .. " (this slot was already paid)"); return end
  if n then slot.paid[n] = true end
  if b.points > 0 and Perks and Perks.award then
    local ok = pcall(Perks.award, b.points, "a bounty", true)
    if ok then state.points = state.points + b.points; parts[#parts + 1] = "+" .. b.points .. " perk points" end
  end
  if b.title and Ach and Ach.grantTitle then
    local ok, got = pcall(Ach.grantTitle, b.title, "weekly bounty")
    if ok and got then parts[#parts + 1] = "title " .. b.title end
  end
  say("done: " .. Bounties.text(b) .. (#parts > 0 and (" (" .. table.concat(parts, ", ") .. ")") or ""))
end
-- progress modes: "add" counts up; "max" keeps the best value; "min" keeps the lowest (swift)
local function advance(b, value, mode)
  if state.done[b.id] then return end
  local slot = slotOf(b); slot.prog = slot.prog or {}
  local cur = slot.prog[b.id]
  if mode == "add" then cur = (cur or 0) + value
  elseif mode == "max" then cur = math.max(cur or 0, value)     -- (no early return: a smaller goal size set in between completes the bounty)
  else cur = math.min(cur or value, value) end
  slot.prog[b.id] = cur; touch()
  local done
  if mode == "min" then done = cur <= b.target else done = cur >= b.target end
  if done then finish(b) end
end
local function each(kind, fn)
  if not opt("enabled") then return end
  for _, period in ipairs({ "daily", "weekly" }) do
    for _, b in ipairs(board(period)) do if b.kind == kind then fn(b) end end
  end
end

-- run bookkeeping (reset at every level)
local run = { bare = 0, flawless = 0, clean = true, noTowers = true, waveStart = nil }
local function resetRun() run = { bare = 0, flawless = 0, clean = true, noTowers = true, waveStart = nil } end
local function onProgress(ev, fn) if Progress then Progress.on(ev, fn, MOD) else ProgressLater = ProgressLater or {}; table.insert(ProgressLater, { ev, fn, MOD }) end end
onProgress("level", resetRun)
onProgress("runstart", resetRun)
onProgress("wavestart", function() run.waveStart = forge.time() end)
onProgress("tower", function() run.noTowers = false; run.bare = 0 end)
onProgress("death", function() run.clean = false; run.flawless = 0 end)
onProgress("wave", function(r, wave)
  if run.noTowers then run.bare = run.bare + 1; each("bare", function(b) advance(b, run.bare, "max") end) end
  if run.clean then run.flawless = run.flawless + 1; each("flawless", function(b) advance(b, run.flawless, "max") end) end
  each("tide", function(b) advance(b, tonumber(wave) or 0, "max") end)
  if run.waveStart and (tonumber(wave) or 0) >= 2 then
    local secs = forge.time() - run.waveStart
    each("swift", function(b) advance(b, secs, "min") end)
  end
  run.waveStart = nil
end)
onProgress("kill", function(r, boss) if boss then each("boss", function(b) advance(b, 1, "add") end) end end)

-- kills by enemy kind: the class name of the enemy contains the kind (DunDefGoblin, DunDefEnemy_Orc...)
local classCache = {}
local function matches(cls, t)
  local c = classCache[cls]; if c == nil then c = {}; classCache[cls] = c end
  local m = c[t]; if m == nil then m = cls:lower():find(t:lower(), 1, true) ~= nil; c[t] = m end
  return m
end
forge.after("DunDefEnemy.Died", function(call)
  if not opt("enabled") then return end
  local r = Progress and Progress.run and Progress.run()
  if not (r and r.started and not r.ended) then return end
  local cls = tostring(try(function() return call:self():class() end, ""))
  if cls == "" then return end
  each("hunt", function(b) if matches(cls, b.type) then advance(b, 1, "add") end end)
end)

-- ------------------------------------------------------------------ console and menu
local function progressText(b)
  local p = Bounties.progressOf(b)
  if Bounties.isDone(b) then return "DONE" end
  if b.kind == "swift" then return p > 0 and string.format("best %.0fs", p) or "not yet" end
  return string.format("%d/%d", p, b.target)
end
local function rewardText(b) local t = {}; if b.points > 0 then t[#t + 1] = b.points .. " pts" end; if b.title then t[#t + 1] = "title" end return table.concat(t, " + ") end
local function listBoard(period)
  local l = board(period)
  forge.log(string.format("bounties (%s, %s): %d goal(s)", period, tostring(period == "weekly" and weekNumber() or dailyKey()), #l))
  for i, b in ipairs(l) do forge.log(string.format("  %d. %s  [%s]  reward %s", i, Bounties.text(b), progressText(b), rewardText(b))) end
end
local resetAt = 0
forge.command("bounty", function(args)
  local a, rest = tostring(args or ""):match("^%s*(%S*)%s*(.-)%s*$")
  a = a:lower()
  if a == "" or a == "today" or a == "day" or a == "daily" then listBoard("daily")
  elseif a == "week" or a == "weekly" then listBoard("weekly")
  elseif a == "all" then listBoard("daily"); listBoard("weekly")
  elseif a == "preview" then
    local k = tonumber(rest)
    if not k then return forge.log("usage: bounty preview <YYYYMMDD>   (shows what the daily board of that date will be)") end
    local l = Bounties.generate("daily", k)
    forge.log("daily board of " .. floor(k) .. ":")
    for i, b in ipairs(l) do forge.log(string.format("  %d. %s  reward %s", i, Bounties.text(b), rewardText(b))) end
  elseif a == "stats" then forge.log(string.format("bounties: %d finished in all, %d perk points paid", state.total, state.points))
  elseif a == "reset" then
    if rest == "confirm" and forge.time() - resetAt < 30 then
      state.day, state.week, state.done, state.total, state.points = {}, {}, {}, 0, 0; boards = {}; touch(); forge.log("bounties: progress cleared")
    else resetAt = forge.time(); forge.log("bounty reset clears all progress and finished marks: type 'bounty reset confirm' within 30 seconds") end
  else forge.log("usage: bounty [today|week|all|stats|preview <YYYYMMDD>|reset confirm]") end
end)

local function onForgeMenu(fn) if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end end
onForgeMenu(function()
  ForgeMenu.page("Bounty board", function()
    local rows = { { label = function() return "Bounty board: " .. (opt("enabled") and "ON" or "off") end, enter = function() S.set(MOD, "enabled", not opt("enabled")) end,
      hint = function() return state.total .. " bounties finished, " .. state.points .. " perk points paid" end } }
    for _, period in ipairs({ "daily", "weekly" }) do
      local l = board(period)
      if #l > 0 then
        local h = period == "weekly" and "Weekly board" or "Daily board"
        rows[#rows + 1] = { header = h, label = function() return h end }
        for _, b in ipairs(l) do
          rows[#rows + 1] = { label = function() return Bounties.text(b) .. ": " .. progressText(b) end, hint = function() return "Reward: " .. rewardText(b) end }
        end
      end
    end
    rows[#rows + 1] = { label = function() return "Tracker on screen: " .. (opt("hud") and "on" or "off") end, enter = function() S.set(MOD, "hud", not opt("hud")) end }
    return rows
  end, { group = "Gameplay", info = "Daily and weekly hunting goals" })
end)

-- ------------------------------------------------------------------ tracker
local WHITE = { r = 1, g = 1, b = 1, a = 1 }
forge.after("DunDefViewportClient.PostRender", function(call)
  if not (opt("enabled") and opt("hud")) then return end
  if ForgeMenu and ForgeMenu.isOpen and ForgeMenu.isOpen() then return end
  local list = board("daily")
  if #list == 0 then return end
  local cv = call:get("Canvas"); if not cv then return end
  local base = forge.call(cv, "GetNudgedScaleTo768", 0.5) or 1
  local sc = base * opt("hud_scale")
  local x, y = opt("hud_x") * base, opt("hud_y") * base     -- (position does not move when the text size changes)
  for _, b in ipairs(list) do
    local done = Bounties.isDone(b)
    forge.call(cv, "SetDrawColor", done and 120 or 235, done and 220 or 225, done and 120 or 170, 255)
    forge.call(cv, "SetPos", x, y)
    forge.call(cv, "DrawTextShadowed", Bounties.text(b) .. "  " .. progressText(b), false, sc, sc, false, false, WHITE, -1, -1, -1, -1)
    y = y + 20 * sc
  end
end)
