-- luasim suite A: every mod file of a set, loaded together into the fake game in each mode (single, host, client, dedicated).
--   lua run.lua modcheck <list file> [--label NAME] [--modes single,host,client] [--minutes 10] [--new mod1,mod2] [--quick]
-- Checks per mode: load without errors; settings declared sanely; commands registered (and every command runs with "" and "help"); no globals
-- leak beyond globals-whitelist.txt; the Forge menu pages build; N virtual minutes of play without errors; forge.all budget per virtual minute;
-- per-frame cost; no growth of timers/memory; disabling a mod mid-wave restores the world.  `--new` names mods that must also bring a menu page,
-- a command and declared settings (contrib mods).
local Sim = require("sim")
local T = require("t")
local Driver = require("driver")
local io_, collect, getenv = Sim.sys.io, Sim.sys.collectgarbage, Sim.sys.os.getenv

local function parseArgs(a)
  local o = { modes = { "single", "host", "client", "dedicated" }, minutes = 10, new = {}, label = "mods", mods = a.mods }
  local i = 1
  o.list = a[i]; i = i + 1
  while a[i] do
    local k, v = a[i], a[i + 1]
    if k == "--label" then o.label = v; i = i + 2
    elseif k == "--modes" then o.modes = {}; for m in v:gmatch("[^,]+") do o.modes[#o.modes + 1] = m end; i = i + 2
    elseif k == "--minutes" then o.minutes = tonumber(v); i = i + 2
    elseif k == "--new" then for m in v:gmatch("[^,]+") do o.new[m] = true end; i = i + 2
    elseif k == "--quick" then o.minutes = 2; i = i + 1
    elseif k == "--no-cleanup" then o.noCleanup = true; i = i + 1
    elseif k == "--only" then o.only = {}; for m in v:gmatch("[^,]+") do o.only[m] = true end; i = i + 2
    else error("modcheck: unknown option " .. tostring(k)) end
  end
  return o
end

local function whitelist()
  local set = {}
  local f = io_.open(Sim.HERE .. "globals-whitelist.txt", "r")
  if f then for line in f:lines() do line = line:gsub("#.*$", ""):gsub("^%s+", ""):gsub("%s+$", ""); if line ~= "" then set[line] = true end end f:close() end
  local extra = getenv("LUASIM_GLOBALS_EXTRA")
  return set, extra
end

-- limits. forge.all scans every object of the game (about 7 ms each): a mod gets this many per virtual minute unless listed in HEAVY.
local ALL_PER_MIN = 40
local ALL_PER_MIN_NEW = 10    -- new (contrib) mods are held to the performance rule: cache handles, no per-frame forge.all
local HEAVY = {      -- mod -> allowed forge.all calls per virtual minute (documented exceptions: known heavy callers, reported not hidden)
  maps = 130,         -- maps.lua polls with forge.all("DunDefViewportClient") / ("WorldInfo") from its 1 s timers (~2 per second); ForgeNet.first would cache them
}
local FRAME_MS_FAIL = 1.0      -- average Lua milliseconds per frame one mod may use in the fake world (the real game is slower: relative measure)
local TIMER_GROWTH = 40        -- live timers may grow by at most this many between minute 2 and the end
local MEM_GROWTH_KB = 20000    -- Lua memory growth between minute 2 and the end (after a full collection)

local function settingChecks(t, s, mode, newMods)
  local seen, seenSig = {}, {}
  for _, d in ipairs(s.rawDecls) do
    local mod = d.mod
    if not (type(mod) == "string") then t:fail("settings " .. tostring(mod), "mod name must be a string") end
    for _, r in ipairs(d.list) do
      local id = d.owner .. ": " .. mod .. "." .. r.key
      local ty = r.type
      if ty == nil then
        local dv = r.default
        ty = type(dv) == "boolean" and "bool" or math.type(dv) == "integer" and "int" or type(dv) == "number" and "number" or (r.options and "choice" or "string")
      end
      ty = ({ boolean = "bool", integer = "int", float = "number", text = "string", enum = "choice" })[ty] or ty
      if ty == "int" or ty == "number" then
        t:check(id .. " has a numeric default", type(r.default) == "number", "default is " .. T.show(r.default))
        t:check(id .. " has min and max", type(r.min) == "number" and type(r.max) == "number", "min=" .. T.show(r.min) .. " max=" .. T.show(r.max) .. " (a slider needs both)")
        if type(r.min) == "number" and type(r.max) == "number" then
          t:check(id .. " min < max", r.min < r.max, r.min .. " .. " .. r.max)
          if type(r.default) == "number" then t:check(id .. " min <= default <= max", r.min <= r.default and r.default <= r.max, r.min .. " <= " .. r.default .. " <= " .. r.max) end
          if r.step ~= nil then t:check(id .. " step is positive and fits the range", type(r.step) == "number" and r.step > 0 and r.step <= (r.max - r.min), "step " .. T.show(r.step) .. " range " .. (r.max - r.min)) end
        end
        if ty == "int" and r.step ~= nil then t:check(id .. " int step is a whole number", math.type(r.step) == "integer" or r.step == math.floor(r.step), "step " .. T.show(r.step)) end
      elseif ty == "choice" then
        t:check(id .. " has options", type(r.options) == "table" and #r.options > 0, "no options")
        if type(r.options) == "table" and #r.options > 0 then
          local found = false; for _, o in ipairs(r.options) do if tostring(o) == tostring(r.default) then found = true end end
          t:check(id .. " default is one of the options", found, "default " .. T.show(r.default))
        end
      elseif ty == "bool" then
        t:check(id .. " bool default", type(r.default) == "boolean", "default " .. T.show(r.default))
      end
      t:check(id .. " has a label", type(r.label) == "string" and r.label ~= "" and r.label ~= r.key, "label " .. T.show(r.label))
      if newMods[d.owner] then t:check(id .. " has a description (new mods)", type(r.desc) == "string" and r.desc ~= "", "no desc") end
      -- the declared copy the loader keeps must agree
      local def = forge.settings.definition(mod, r.key)
      t:check(id .. " is stored by the loader", def ~= nil, "forge.settings.definition returned nil")
      local key = mod .. "." .. r.key
      -- a mod may add to another mod's declaration (ForgeKeys.register re-declares the whole set); a CHANGED definition is a conflict
      local sig = table.concat({ tostring(ty), tostring(r.default), tostring(r.min), tostring(r.max), r.options and table.concat(r.options, "|") or "" }, ";")
      if seen[key] and seen[key] ~= d.owner and seenSig[key] ~= sig then t:fail(id .. " is declared differently by two mods", seen[key] .. " (" .. seenSig[key] .. ") and " .. d.owner .. " (" .. sig .. ")") end
      seen[key] = seen[key] or d.owner; seenSig[key] = seenSig[key] or sig
    end
  end
  -- the values read back are inside their limits
  for _, e in ipairs(forge.settings.declared()) do
    for _, st in ipairs(e.settings) do
      if st.type == "int" or st.type == "number" then
        local v = forge.settings.get(e.mod, st.key)
        if st.min and st.max then t:check("value of " .. e.mod .. "." .. st.key .. " is inside min/max", v >= st.min and v <= st.max, v) end
        -- nudge stays inside the range and set() clamps
        local hi = forge.settings.set(e.mod, st.key, (st.max or 1e9) + 1000)
        if st.max then t:check(e.mod .. "." .. st.key .. " clamps to max", hi == st.max, hi) end
        forge.settings.set(e.mod, st.key, nil)
      end
    end
  end
end

local function commandChecks(t, s, mode, modNames, newMods)
  local counts = {}
  for name, c in pairs(s.cmds) do
    counts[c.mod] = (counts[c.mod] or 0) + 1
    t:check("command '" .. name .. "' (" .. c.mod .. ") has a usable name", name:match("^[a-z0-9_%-]+$") ~= nil, "use lower case letters, digits, - and _")
  end
  for _, d in ipairs(s.dupes) do t:fail("command '" .. d.cmd .. "' is registered twice", d.first .. " and " .. d.second .. " (the later one replaces the first)") end
  for m in pairs(newMods) do t:check("new mod " .. m .. " registers a command", (counts[m] or 0) >= 1, "forge.command(...) is required") end
  return counts
end

local function menuChecks(t, s, mode)
  if not ForgeMenu or type(ForgeMenu.pages) ~= "table" then return 0 end
  local n = 0
  for title, build in pairs(ForgeMenu.pages) do
    n = n + 1
    local ok, rows = pcall(build)
    if not ok then t:fail("menu page '" .. title .. "' builds (" .. mode .. ")", rows)
    elseif type(rows) ~= "table" then t:fail("menu page '" .. title .. "' returns rows", T.show(rows))
    else
      t:ok("menu page '" .. title .. "' builds")
      for i, r in ipairs(rows) do
        for _, f in ipairs({ "label", "hint" }) do
          if type(r[f]) == "function" then
            local ok2, err = pcall(r[f])
            if not ok2 then t:fail("menu page '" .. title .. "' row " .. i .. " " .. f .. " (" .. mode .. ")", err) end
          end
        end
        if r.label == nil then t:fail("menu page '" .. title .. "' row " .. i .. " has a label") end
      end
    end
  end
  return n
end

local function newSim(opts, mods, mode, extra)
  local s = Sim.new{ mode = mode, mods = mods, seed = 11, journal = false, off = extra and extra.off }
  s:load()
  return s
end

local function filterMods(mods, only)
  if not only then return mods end
  local o = {}; for _, m in ipairs(mods) do if only[m.name] then o[#o + 1] = m end end return o
end

local function restoreCheck(t, mods, mode, name)
  -- turn the mod on, start a wave, turn it off in the middle of it: what the mod changed in the world must be back
  local s = newSim(nil, mods, mode)
  local w = s.w
  local base = {}
  local KEYS_MAIN = { "GlobalEnemyHealthMultiplier", "GlobalEnemyDamageMultiplier", "GlobalEnemySpeedMultiplier" }
  local KEYS_PAWN = { "GroundSpeed", "AdditionalSpeedMultiplier", "DrawScale", "HealthMax", "MaxManaPower", "DifficultyHealthMultiplier" }
  local function snap()
    local o = {}
    for _, k in ipairs(KEYS_MAIN) do o["main." .. k] = w.main.props[k] end
    if w.pawn then for _, k in ipairs(KEYS_PAWN) do o["pawn." .. k] = w.pawn.props[k] end end
    return o
  end
  w:newLevel()
  base = snap()
  forge.settings.set(name, "enabled", true)
  w:beginWave(); w:spawnEnemy("Goblin"); w:spawnEnemy("Ogre")
  s:advance(2, { render = false })
  forge.settings.set(name, "enabled", false)
  s:advance(1, { render = false })
  local after = snap()
  for k, v in pairs(base) do
    local a = after[k]
    local same = (a == v) or (type(a) == "number" and type(v) == "number" and math.abs(a - v) < 1e-6)
    t:check(name .. ": disabling it restores " .. k .. " (" .. mode .. ")", same, "was " .. T.show(v) .. ", now " .. T.show(a))
  end
  w:endWave()
  s:advance(1, { render = false })
  w:newLevel()
  t:noErrors(name .. ": enable/disable mid-wave raises no errors (" .. mode .. ")", s)
  s:close()
end

local function runMode(t, o, mods, mode, white)
  t:group("mode " .. mode)
  local s = newSim(o, mods, mode)
  -- A. loading
  local failed = 0
  for _, info in ipairs(s.loadInfo) do
    if info.state ~= "loaded" then failed = failed + 1; t:fail("mod " .. info.name .. " loads (" .. mode .. ")", info.state .. ": " .. tostring(info.error)) else t:ok("load " .. info.name) end
  end
  t:noErrors("loading raised no errors (" .. mode .. ")", s)
  -- B. settings
  settingChecks(t, s, mode, o.new)
  -- C. commands
  local counts = commandChecks(t, s, mode, mods, o.new)
  -- D. global leaks
  local d = s:globalDiff()
  local wl, extra = white()
  local okNames = {}
  if extra then for n in extra:gmatch("[^,]+") do wl[n] = true end end
  for _, n in ipairs(d.added) do if not wl[n] then okNames[#okNames + 1] = n end end
  t:check("no global leaks beyond the whitelist (" .. mode .. ")", #okNames == 0, "new globals: " .. table.concat(okNames, ", ") .. " (use 'local'; deliberate API tables go into tests/luasim/globals-whitelist.txt)")
  t:check("no builtin global was replaced (" .. mode .. ")", #d.changed == 0, table.concat(d.changed, ", "))
  t:check("no standard library table was modified (" .. mode .. ")", #d.libs == 0, table.concat(d.libs, ", "))
  -- E. menu
  local pages = menuChecks(t, s, mode)
  for m in pairs(o.new) do t:check("new mod " .. m .. " is loaded (" .. mode .. ")", s.loaded[m] and s.loaded[m].state == "loaded") end
  -- F. play
  collect(); collect()
  local cpu0 = {}
  s:advance(0.0001, { render = false })
  local dt = 1 / 30
  local minutes = o.minutes
  local t2mem, t2timers
  for min = 1, minutes do
    for k, st in pairs(s.stats) do cpu0[k] = cpu0[k] or 0 end
    local before = {}
    for k, st in pairs(s.stats) do before[k] = st.cpu end
    Driver.run(s, 60, { dt = dt })
    if min == 2 then collect(); collect(); t2mem = collect("count"); t2timers = s:timerCount() end
    s.frameCpuSamples = s.frameCpuSamples or {}
    for k, st in pairs(s.stats) do s.frameCpuSamples[k] = (s.frameCpuSamples[k] or 0) + (st.cpu - (before[k] or 0)) end
  end
  Driver.finish(s)
  t:noErrors(minutes .. " virtual minute(s) of play raise no errors (" .. mode .. ")", s)
  -- every error line, grouped per mod (so the report says which mod)
  local per = {}
  for _, e in ipairs(s.errs) do per[e.mod] = per[e.mod] or { n = 0, first = e }; per[e.mod].n = per[e.mod].n + 1 end
  for m, p in pairs(per) do t:fail("mod " .. m .. " errors (" .. mode .. ")", p.n .. "x, first: " .. p.first.what .. ": " .. p.first.msg) end
  -- forge.all budget
  local heavy = {}
  for m, st in pairs(s.stats) do
    local mx, tot = s:allCallsPerMinute(m)
    local limit = HEAVY[m] or (o.new[m] and ALL_PER_MIN_NEW) or ALL_PER_MIN
    if mx > 0 then heavy[#heavy + 1] = { m, mx, tot } end
    t:check(m .. ": forge.all calls per virtual minute (" .. mode .. ")", mx <= limit, mx .. " in the busiest minute, limit " .. limit .. " (cache with ForgeNet.first/controllers, or document it in HEAVY)")
  end
  table.sort(heavy, function(a, b) return a[2] > b[2] end)
  local top = {}
  for i = 1, math.min(5, #heavy) do top[#top + 1] = heavy[i][1] .. "=" .. heavy[i][2] .. "/min" end
  t:info("(" .. mode .. ") heaviest forge.all callers: " .. (#top > 0 and table.concat(top, ", ") or "none"))
  -- frame cost (relative: the fake world is cheap)
  local frames = minutes * 60 * 30
  local cost = {}
  for m, total in pairs(s.frameCpuSamples or {}) do cost[#cost + 1] = { m, total * 1000 / frames } end
  table.sort(cost, function(a, b) return a[2] > b[2] end)
  local ctop = {}
  for i = 1, math.min(5, #cost) do ctop[#ctop + 1] = string.format("%s=%.3fms", cost[i][1], cost[i][2]) end
  t:info("(" .. mode .. ") most Lua time per frame: " .. table.concat(ctop, ", "))
  for _, c in ipairs(cost) do t:check(c[1] .. ": Lua time per frame (" .. mode .. ")", c[2] <= FRAME_MS_FAIL, string.format("%.3f ms average in the fake world, limit %.1f", c[2], FRAME_MS_FAIL)) end
  -- leaks
  if minutes > 2 and t2timers then
    t:check("timers do not pile up (" .. mode .. ")", s:timerCount() - t2timers <= TIMER_GROWTH, t2timers .. " -> " .. s:timerCount())
    collect(); collect()
    local grew = collect("count") - t2mem
    t:check("Lua memory does not grow without bound (" .. mode .. ")", grew <= MEM_GROWTH_KB, string.format("grew %.0f KB since minute 2", grew))
  end
  t:check("timer limit not reached (" .. mode .. ")", s:timerCount() < 480, s:timerCount() .. " timers")
  local tot = 0; for _, n in pairs(counts) do tot = tot + n end
  t:info(string.format("(%s) %d mods, %d hooks, %d commands, %d tick functions, %d menu pages, %d timers alive", mode, #s.loadInfo, #s.hooks, tot, #s.tickFns, pages, s:timerCount()))
  s:close()

  -- G. commands with no arguments and with "help"
  local s2 = newSim(o, mods, mode)
  local names = {}
  for n in pairs(s2.cmds) do names[#names + 1] = n end
  table.sort(names)
  s2.w:newLevel()
  for _, n in ipairs(names) do
    local c = s2.cmds[n]
    if n ~= "selftest" and n ~= "perf" then   -- long running diagnostics have their own tests
      for _, arg in ipairs({ "", "help" }) do
        local ok = s2:cmd(n .. " " .. arg)
        t:check("command '" .. n .. " " .. arg .. "' (" .. c.mod .. ", " .. mode .. ") does not fail", ok ~= false, s2.errs[#s2.errs] and s2.errs[#s2.errs].msg)
      end
      s2:advance(0.2, { render = true })
    end
  end
  t:noErrors("commands left no errors behind (" .. mode .. ")", s2)
  s2:close()
end

local function execute(a)
  local o = parseArgs(a)
  local t = T.new("luasim mods [" .. o.label .. "]")
  local mods = o.mods or filterMods(Sim.listMods(o.list), o.only)
  local white = whitelist
  t:info("mods: " .. #mods .. " file(s); modes: " .. table.concat(o.modes, ", ") .. "; " .. o.minutes .. " virtual minute(s) per mode")
  for _, mode in ipairs(o.modes) do runMode(t, o, mods, mode, white) end
  -- new mods bring a Forge menu page: the page count grows when the mod is added
  for name in pairs(o.new) do
    local without = {}
    for _, md in ipairs(mods) do if md.name ~= name then without[#without + 1] = md end end
    local function pageCount(list)
      local s = newSim(o, list, "host"); local n = 0
      if ForgeMenu and ForgeMenu.pages then for _ in pairs(ForgeMenu.pages) do n = n + 1 end end
      s:close(); return n
    end
    local hasMenu = false
    for _, md in ipairs(mods) do if md.name == "forgemenu" then hasMenu = true end end
    if hasMenu then t:check("new mod " .. name .. " adds a Forge menu page", pageCount(mods) > pageCount(without), "use the onForgeMenu(fn) pattern of chaos.lua")
    else t:info("no forgemenu.lua in this mod set: the menu page of " .. name .. " was not checked") end
  end
  if not o.noCleanup then
    -- H. disable/cleanup: every mod with an "enabled" setting, in host and single mode
    t:group("disable and cleanup")
    local s = newSim(o, mods, "host")
    local names = {}
    for _, e in ipairs(forge.settings.declared()) do
      for _, st in ipairs(e.settings) do if st.key == "enabled" and st.type == "bool" then names[#names + 1] = e.mod end end
    end
    s:close()
    table.sort(names)
    for _, name in ipairs(names) do restoreCheck(t, mods, "host", name); restoreCheck(t, mods, "single", name) end
  end
  return t
end

return { run = execute, main = function(...) execute({ ... }):finish() end }
