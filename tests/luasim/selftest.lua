-- luasim suite S: tests of the harness itself (so a broken harness cannot make the mod checks pass by accident).
--   lua run.lua selftest <base list file>      base list = a mods list that contains at least forgenet, forgemult, forgemenu, forgekeys, godmode
-- (a) the fake loader behaves like the real one (timers, hooks, store, fs, settings, sandbox); (b) the mod checks FAIL on deliberately bad mods
-- (tests/luasim/fixtures) and pass on the good one.
local Sim = require("sim")
local T = require("t")
local Modcheck = require("modcheck")
local print_ = Sim.sys.print

local function names(list) local o = {}; for _, m in ipairs(list) do o[m.name] = m end return o end
local CORE = { "forgenet", "forgemult", "forgemenu", "forgekeys", "godmode", "commondefs", "hud" }

local function main(baseList)
  local t = T.new("luasim self-test")
  local all = Sim.listMods(baseList)
  local byName = names(all)
  local base = {}
  for _, n in ipairs(CORE) do if byName[n] then base[#base + 1] = byName[n] end end
  local function fx(n) return { name = n, path = Sim.HERE .. "fixtures/" .. n .. ".lua" } end
  local function withFx(...)
    local l = {}
    for _, m in ipairs(base) do l[#l + 1] = m end
    for _, n in ipairs({ ... }) do l[#l + 1] = fx(n) end
    table.sort(l, function(a, b) return a.name:lower() < b.name:lower() end)
    return l
  end
  local function inline(code, extraBase) -- a sim with one inline mod
    local list = {}
    for _, m in ipairs(extraBase or {}) do list[#list + 1] = m end
    list[#list + 1] = { name = "inline", code = code }
    return list
  end

  -- ---------------------------------------------------------------- (a) the fake loader
  t:group("fake loader")
  do
    local s = Sim.new{ mode = "single", mods = inline([[
      T_hits = {}
      forge.hook("DunDefPlayer.TakeDamage", function(call) T_hits[#T_hits + 1] = "before"; call:set("DamageAmount", call:get("DamageAmount") * 2) end)
      forge.after("DunDefPlayer.TakeDamage", function(call) T_hits[#T_hits + 1] = "after" end)
      forge.hook("TakeDamage", function(call) T_hits[#T_hits + 1] = "any" end)
      forge.command("Echo", function(a) T_hits[#T_hits + 1] = "echo:" .. a end)
      local ticks = 0
      forge.tick(function(dt) ticks = ticks + 1; T_ticks = ticks; T_dt = dt end)
      forge.timer(2, function() T_hits[#T_hits + 1] = "timer" end)
      T_every = forge.every(1, function() T_hits[#T_hits + 1] = "every" end)
      T_cancelled = forge.timer(1, function() T_hits[#T_hits + 1] = "never" end); forge.cancel(T_cancelled)
      T_hasIo = io ~= nil or os.execute ~= nil or load ~= nil or dofile ~= nil or require ~= nil or debug ~= nil
      T_lateOk, T_lateErr = nil, nil
      forge.timer(0.5, function() T_lateOk, T_lateErr = pcall(forge.hook, "X.Y", function() end) end)
    ]]) }
    s:load()
    t:truthy("the mod loaded", s.loadInfo[1].state == "loaded", s.loadInfo[1].error)
    t:eq("no io/os.execute/load/dofile/require/debug for mods", T_hasIo, false)
    local r = s:fire("DunDefPlayer.TakeDamage", s.w.pawn, { DamageAmount = 10 }, function(self, a) self.props.Health = self.props.Health - a.DamageAmount end)
    t:eq("before hook changed the argument the original sees", s.w.pawn.props.Health, 1000 - 20)
    t:eq("hook order: before, any-class before, after", table.concat(T_hits, ","), "before,any,after")
    t:eq("bare 'TakeDamage' hook ran for the class", #s:hookedBy("DunDefPlayer.TakeDamage"), 3)
    t:eq("a hook of another class does not run", #s:hookedBy("DunDefEnemy.PostBeginPlay"), 0)
    t:truthy("command names are lower-cased", s:cmd("ECHO hi there"))
    t:eq("command received the rest of the line", T_hits[#T_hits], "echo:hi there")
    s:advance(2.1, { render = false })
    t:truthy("tick ran every frame", T_ticks and T_ticks >= 60, T_ticks)
    t:near("tick dt", T_dt, 1 / 30, 1e-9)
    local joined = table.concat(T_hits, ",")
    t:contains("timer ran once", joined, "timer")
    t:eq("timer ran exactly once", select(2, joined:gsub("timer", "")), 1)
    t:eq("every(1) ran about twice in 2.1 s", select(2, joined:gsub("every", "")), 2)
    t:falsy("cancelled timer never ran", joined:find("never"))
    t:eq("registering a hook while the game runs is refused", T_lateOk, false)
    t:contains("...with the loader's message", tostring(T_lateErr), "at the top of the file")
    t:truthy("the sim restores the globals when closed", s:globalDiff() ~= nil)
    s:close()
    t:eq("the global T_hits is gone after close", T_hits, nil)
    t:eq("io is back for the test code", io ~= nil, true)
    -- a hook that blocks
    local s2 = Sim.new{ mode = "single", mods = inline([[ forge.hook("DunDefPlayer.TakeDamage", function(call) call:block(true) end) ]]) }
    s2:load()
    local r2 = s2:fire("DunDefPlayer.TakeDamage", s2.w.pawn, { DamageAmount = 10 }, function(self, a) self.props.Health = 0 end)
    t:eq("call:block stops the original", s2.w.pawn.props.Health, 1000)
    t:eq("block result is returned", r2.result, true)
    s2:close()
  end

  t:group("errors and budget")
  do
    local s = Sim.new{ mode = "single", mods = inline([[
      forge.command("boom", function() error("kaboom") end)
      forge.command("spin", function() while true do end end)
      forge.tick(function() if forge.time() > 101 then local x; return x.y end end)
    ]]) }
    s:load()
    local ok = s:cmd("boom")
    t:eq("an error in a command is caught", ok, false)
    t:eq("...and counted per mod", s:errors("inline")[1].msg:find("kaboom") ~= nil, true)
    local t0 = Sim.sys.os.clock()
    ok = s:cmd("spin")
    t:eq("a runaway command is stopped", ok, false)
    t:contains("...with the loader's message", s.errs[#s.errs].msg, "ran too long")
    t:check("...within about a second", Sim.sys.os.clock() - t0 < 2)
    s:advance(2, { render = false })
    t:check("an error in a tick does not stop the frames", s.frames >= 60 and #s:errors("inline") > 2)
    local perf = forge.perf.errors(0)
    t:truthy("forge.perf.errors lists them", #perf >= 2 and perf[1].mod == "inline")
    local snap = forge.perf.snapshot(false)
    t:truthy("forge.perf.snapshot has the mod", snap.mods[1] ~= nil and snap.mods[1].errors > 0)
    s:close()
  end

  t:group("store, fs, settings")
  do
    local s = Sim.new{ mode = "single", mods = inline([[
      forge.command("save", function() forge.store("k", { a = 1, b = { 2, 3 }, c = "x" }) end)
      forge.command("badstore", function() forge.store("k2", { f = function() end }) end)
      forge.command("badkey", function() forge.store("bad key!", 1) end)
    ]]) }
    s:load()
    s:cmd("save")
    local keep = s.cur
    s.cur = "inline"
    t:eq("data stored by a command is NOT found by the mod itself (the loader files it under 'command <name>')", forge.recall("k", nil), nil)
    s.cur = "command save"
    local v = forge.recall("k", nil)
    s.cur = keep
    t:eq("store/recall round trip (table)", v and v.b and v.b[2], 3)
    t:eq("recall of a missing key gives the default", forge.recall("nothing", "dflt"), "dflt")
    t:eq("a function cannot be stored", s:cmd("badstore"), false)
    t:contains("...with the loader's message", s.errs[#s.errs].msg, "only numbers, text, booleans and tables")
    t:eq("a bad stored name is refused", s:cmd("badkey"), false)
    -- fs
    t:eq("fs.write replays", forge.fs.write("replays", "Run_1", "{}"), true)
    t:eq("fs.read replays", forge.fs.read("replays", "Run_1"), "{}")
    t:raises("waves is read-only", function() forge.fs.write("waves", "x", "{}") end, "read-only")
    t:raises("upper case names are refused in lower-only areas", function() forge.fs.write("bosses", "Warlord", "return {}") end, "letters, digits")
    t:raises("path tricks are refused", function() forge.fs.read("replays", "../x") end, "file names may use")
    t:raises("bridge: only perf/selftest/mp may be written", function() forge.fs.write("bridge", "other", "x") end, "only perf, selftest and mp")
    local a, why = forge.fs.write("bridge", "perf", "x")
    t:check("bridge writes need Bridge=1", a == nil and why:find("Bridge=1") ~= nil, why)
    t:eq("fs.list shows the replay", forge.fs.list("replays")[1].name, "Run_1")
    t:eq("fs.remove deletes it", forge.fs.remove("replays", "Run_1"), true)
    t:raises("fs.remove cannot touch waves", function() forge.fs.remove("waves", "x") end, "read-only")
    t:raises("fs.remove is limited to replays/bosses/heroes", function() forge.fs.remove("bridge", "perf") end, "only works in")
    -- settings (the loader's own Lua code)
    forge.settings.declare("fxs", { n = { type = "number", default = 2, min = 1, max = 5, step = 0.5, label = "N" }, b = { type = "bool", default = false, label = "B" }, c = { type = "choice", default = "a", options = { "a", "b", "c" }, label = "C" } })
    t:eq("setting default", forge.settings.get("fxs", "n"), 2.0)
    t:eq("set clamps to max", forge.settings.set("fxs", "n", 99), 5.0)
    t:eq("set clamps to min", forge.settings.set("fxs", "n", -3), 1.0)
    t:eq("nudge moves by step", forge.settings.nudge("fxs", "n", 1), 1.5)
    t:eq("choice nudge cycles", forge.settings.nudge("fxs", "c", -1), "c")
    t:raises("a value outside a choice is refused", function() forge.settings.set("fxs", "c", "zzz") end, "options")
    local seen
    forge.settings.onchange("fxs", function(k, new, old) seen = k .. ":" .. tostring(old) .. ">" .. tostring(new) end)
    forge.settings.set("fxs", "b", true)
    t:eq("onchange handler runs", seen, "b:false>true")
    t:eq("reset gives back the default", forge.settings.reset("fxs", "n"), 2.0)
    t:eq("netdriver default", forge.netdriver(), "steam")
    t:eq("netdriver switch", forge.netdriver("ip"), "ip")
    s:close()
  end

  t:group("world and modes")
  do
    for _, mode in ipairs({ "single", "host", "client", "dedicated" }) do
      local s = Sim.new{ mode = mode, mods = base }
      s:load()
      local want = ({ single = 0, dedicated = 1, host = 2, client = 3 })[mode]
      t:eq(mode .. ": ForgeNet.mode", ForgeNet and ForgeNet.mode(), want)
      t:eq(mode .. ": isHost", ForgeNet.isHost(), want <= 2)
      t:eq(mode .. ": isClient", ForgeNet.isClient(), want == 3)
      if mode ~= "dedicated" then t:eq(mode .. ": local controller", ForgeNet.localPC() == s.w.pc, true) end
      t:eq(mode .. ": players", #ForgeNet.players(), mode == "host" and 2 or 1)
      if mode == "host" then
        t:eq("host: isLocalPawn(own)", ForgeNet.isLocalPawn(s.w.pawn), true)
        t:eq("host: isLocalPawn(friend)", ForgeNet.isLocalPawn(s.w.friend.pawn), false)
        -- godmode protects only the own hero
        s.w.pawn.props.Health = 1000; s.w.friend.pawn.props.Health = 1000
        s.w:damage(s.w.pawn, 50); s.w:damage(s.w.friend.pawn, 50)
        t:eq("host: god mode keeps the own hero whole", s.w.pawn.props.Health, 1000)
        t:eq("host: ...but not the friend", s.w.friend.pawn.props.Health, 950)
      end
      s:close()
    end
    local s = Sim.new{ mode = "host", mods = base }
    s:load()
    local e = s.w:spawnEnemy("Orc")
    t:eq("a spawned enemy exists in forge.all", #forge.all("DunDefEnemy"), 1)
    t:eq("forge.all matches subclasses", #forge.all("DunDefPawn") >= 3, true)
    t:eq("forge.all does not list templates", #forge.all("DunDefEnemy"), 1)
    t:truthy("forge.find finds an archetype", forge.find("DunDefArchetypes.EnemyOgre"))
    t:eq("forge.find is case insensitive", forge.find("dundefarchetypes.enemyogre") == forge.find("DunDefArchetypes.EnemyOgre"), true)
    e:destroy()
    t:eq("a destroyed object leaves forge.all", #forge.all("DunDefEnemy"), 0)
    t:raises("a destroyed handle raises", function() return e:path() end, "no longer exists")
    t:eq("objects compare by identity", s.w.pawn == forge.all("DunDefPlayer")[1] or s.w.pawn == forge.all("DunDefPlayer")[2], true)
    -- vectors are copies
    local loc = s.w.pawn:get("Location"); loc.x = 99999
    t:eq("get returns a copy of a vector", s.w.pawn.props.Location.x, 100)
    -- list/struct handles
    s.w.pawn.props.Bag = { { n = 1 }, { n = 2 } }
    local arr = s.w.pawn:array("Bag")
    t:eq("array handle length", #arr, 2)
    arr:add({ n = 3 })
    t:eq("array handle add writes through", #s.w.pawn.props.Bag, 3)
    t:eq("array handle get", arr:get(2).n, 2)
    -- canvas draw recording
    s:advance(0.6)
    t:truthy("the canvas recorded the draw calls of the HUD", s.lastDraws and #s.lastDraws > 0, "no draws")
    s:close()
  end

  -- ---------------------------------------------------------------- (b) the checks have teeth
  t:group("the mod checks catch bad mods")
  local function run(label, list, extra)
    T.silent = true
    local args = { "", "--modes", "single", "--minutes", "2", "--label", label, mods = list }
    for _, a in ipairs(extra or {}) do args[#args + 1] = a end
    local ok, res = pcall(Modcheck.run, args)
    T.silent = false
    if not ok then t:fail(label .. ": the check run itself crashed", res) return { fails = {}, failed = 0 } end
    return res
  end
  local function hasFail(res, sub) for _, f in ipairs(res.fails) do if f:find(sub, 1, true) then return true end end return false end
  local function expect(label, fixture, sub, extra)
    local res = run(label, withFx(fixture), extra or { "--no-cleanup" })
    t:check(label .. ": reported '" .. sub .. "'", hasFail(res, sub), "failures were: " .. table.concat(res.fails, " | "):sub(1, 400))
  end
  expect("bad syntax", "fx_bad_syntax", "fx_bad_syntax loads")
  expect("error at load", "fx_throws_on_load", "fx_throws_on_load loads")
  expect("global leak", "fx_leaks_global", "no global leaks")
  expect("library change", "fx_leaks_global", "no standard library table was modified")
  expect("default below min", "fx_bad_settings", "range_off min <= default <= max")
  expect("no limits", "fx_bad_settings", "no_limits has min and max")
  expect("no label", "fx_bad_settings", "no_label has a label")
  expect("big step", "fx_bad_settings", "big_step step is positive and fits the range")
  expect("choice default", "fx_bad_settings", "default is one of the options")
  expect("tick error (by mod)", "fx_tick_error", "fx_tick_error")
  expect("forge.all every frame", "fx_heavy_all", "fx_heavy_all: forge.all calls per virtual minute")
  expect("unrestored multiplier", "fx_unrestored", "disabling it restores main.GlobalEnemyHealthMultiplier", { "--modes", "single", "--minutes", "1" })
  expect("duplicate command", "fx_dup_command", "command 'god' is registered twice")
  expect("late hook registration", "fx_late_register", "fx_late_register")
  expect("runaway command", "fx_runaway", "command 'spin ")
  -- the good one passes everything, also as a new mod (description, command, menu page, strict forge.all limit)
  local good = run("good mod", withFx("fx_good"), { "--new", "fx_good", "--minutes", "2" })
  t:check("the good fixture passes all checks (also as a new mod)", good.failed == 0, "failures were: " .. table.concat(good.fails, " | "):sub(1, 600))
  t:check("...and ran many checks", good.passed > 200, good.passed)
  -- a new mod without command/page/description is refused
  local plain = run("plain new mod", withFx("fx_heavy_all"), { "--new", "fx_heavy_all", "--no-cleanup", "--minutes", "1" })
  t:check("a new mod without a command is refused", hasFail(plain, "new mod fx_heavy_all registers a command"), table.concat(plain.fails, " | "):sub(1, 300))
  t:check("a new mod without a menu page is refused", hasFail(plain, "adds a Forge menu page"), table.concat(plain.fails, " | "):sub(1, 300))
  return t
end

return { main = function(...) main(...):finish() end, run = main }
