-- luasim: a fake Dungeon Defenders + Forge loader for offline unit tests of the Lua mods. Plain Lua 5.4, no dependencies.
--
--   local Sim = require("sim")                      -- (package.path must contain this folder; luasim-tests.js and run scripts do it)
--   local s = Sim.new{ mode = "host", modsDir = "path/to/mods" }
--   s:load()                                         -- installs `forge`, loads every mod file (name order, like the loader)
--   s:fire("DunDefPlayer.TakeDamage", s.w.pawn, { DamageAmount = 50 })
--   s:cmd("god")                                     -- console command
--   s:advance(60)                                    -- one virtual minute of frames (ticks, timers, PostRender hooks)
--   s:close()                                        -- remove everything the mods put into the global state
--
-- What is faithful to loader/proxy.cpp: load order, the safe library set (no io/os.execute/load/dofile/require/debug), hook/after/command
-- registration rules (only while loading, names lower-cased), timers (min 0.01 s, 500 at most, forge.cancel), forge.store/recall (same
-- serializer limits, namespaced by mod), forge.fs (areas, name rules, caps), forge.settings (the REAL Lua code of the loader, taken from
-- proxy.cpp), forge.perf/forge.mods/forge.guard, errors inside mod callbacks are caught, logged and counted (never abort the run), and a
-- CPU budget that stops runaway mod code. What is NOT: game rules. Objects are plain tables with the properties the world builder (world.lua)
-- or the test gives them; reading an unknown property returns nil (and is counted in s.misses so gaps in the fake world are visible).

local io_, os_, load_, loadfile_, debug_, require_, collectgarbage_, dofile_ = io, os, load, loadfile, debug, require, collectgarbage, dofile
local clock_ = os.clock
local HERE = (debug.getinfo(1, "S").source:match("^@(.*[/\\])") or "./")

package.path = HERE .. "?.lua;" .. package.path

local Sim = {}
Sim.__index = Sim
Sim.sys = { print = print, io = io_, os = os_, load = load_, loadfile = loadfile_, debug = debug_, require = require_, collectgarbage = collectgarbage_, dofile = dofile_ }
Sim.HERE = HERE

local function copyval(v)
  if type(v) ~= "table" or getmetatable(v) ~= nil then return v end
  local c = {}
  for k, x in pairs(v) do c[k] = copyval(x) end
  return c
end
Sim.copy = copyval

local function readFile(p) local f = io_.open(p, "rb"); if not f then return nil end local t = f:read("a"); f:close(); return t end
Sim.readFile = readFile

-- ------------------------------------------------------------------ class hierarchy (isA / forge.all subclass matching)
local PARENTS = {
  Actor = "Object", Pawn = "Actor", DunDefPawn = "Pawn", DunDefPlayer = "DunDefPawn", DunDefPlayer_Summoner = "DunDefPlayer",
  DunDefEnemy = "DunDefPawn", DunDefTower = "Actor", DunDefTower_SummonEnemy = "DunDefTower", DunDefDroppedEquipment = "Actor",
  DunDefCrystalCore = "Actor", PlayerStart = "Actor", Controller = "Actor", PlayerController = "Controller", DunDefPlayerController = "PlayerController",
  GameInfo = "Info", Info = "Actor", WorldInfo = "Info", GameReplicationInfo = "Info", DunDefGameReplicationInfo = "GameReplicationInfo",
  PlayerReplicationInfo = "Info", DunDefPlayerReplicationInfo = "PlayerReplicationInfo", Main = "Object", HUD = "Actor", DunDefHUD = "HUD",
  Canvas = "Object", Texture2D = "Object", ViewportClient = "Object", GameViewportClient = "ViewportClient", DunDefViewportClient = "GameViewportClient",
  Console = "Object", LocalPlayer = "Object", UIInteraction = "Object", HeroManager = "Object", EquipmentItem = "Object", Equipment = "Object",
  DunDefGoblin = "DunDefEnemy", DunDefKobold = "DunDefEnemy", DunDefOrc = "DunDefEnemy", DunDefOgre = "DunDefEnemy", DunDefDarkElf = "DunDefEnemy",
  DunDefDarkElfWarrior = "DunDefEnemy", DunDefSkeleton = "DunDefEnemy", DunDefWyvern = "DunDefEnemy",
  SeqEvent_RemoteEvent = "Object", Engine = "Object", GameEngine = "Engine", DunDefHero = "Object",
}
Sim.PARENTS = PARENTS

-- ------------------------------------------------------------------ objects
local Obj = {}
Obj.__index = Obj
Sim.Obj = Obj
local nextId = 0x10000000

-- properties that exist only on some classes: reading one from another class raises an error like the game (mods use pcall(obj.get) to find out what an object is)
-- prop -> list of classes that have it; an explicit value in obj.props always wins. Extend with Sim.PROP_OWNERS["Name"] = { "Class", ... }
Sim.PROP_OWNERS = {
  DifficultyHealthMultiplier = { "DunDefEnemy" }, bIsPetOwned = { "DunDefProjectile" }, Pawn = { "Controller" }, myHero = { "DunDefPlayerController" },
  CreatorHero = { "DunDefTower" }, UpgradeLevel = { "DunDefTower" }, TowerArchetype = { "DunDefTower" },
}
local function alive(o) if rawget(o, "_dead") then error("the object no longer exists (" .. tostring(rawget(o, "_path")) .. ")", 3) end end

local function isAClass(cls, want)
  local n = 0
  while cls and n < 40 do if cls == want then return true end cls = PARENTS[cls]; n = n + 1 end
  return false
end
Sim.isAClass = isAClass

-- list handles (Structs=1): live views of a Lua table
local ListH = {}
-- an item that is a table of members is a struct: it comes back as a struct handle (item:get("Member"), item.Member), like the game
local structOf
local function wrapItem(v) if type(v) == "table" and getmetatable(v) == nil then return structOf(v) end return v end
ListH.__index = function(t, k)
  if type(k) == "number" then return wrapItem(rawget(t, "_t")[k]) end
  return ListH[k]
end
ListH.__newindex = function(t, k, v)
  local a = rawget(t, "_t")
  if type(k) ~= "number" or k < 1 or k > #a + 1 then error("index " .. tostring(k) .. " is out of range (1 to " .. (#a + 1) .. ")", 2) end
  a[k] = copyval(v)
end
ListH.__len = function(t) return #rawget(t, "_t") end
function ListH:len() return #self._t end
function ListH:get(i) local v = self._t[i]; if i < 1 or i > #self._t then error("index " .. tostring(i) .. " is out of range", 2) end return wrapItem(v) end
function ListH:set(i, v) if i < 1 or i > #self._t + 1 then error("index " .. tostring(i) .. " is out of range", 2) end self._t[i] = copyval(v) end
function ListH:add(v) self._t[#self._t + 1] = v == nil and {} or copyval(v); return #self._t end
function ListH:insert(i, v) table.insert(self._t, i, copyval(v)) end
function ListH:remove(i, n) for _ = 1, n or 1 do table.remove(self._t, i) end end
function ListH:clear() for i = #self._t, 1, -1 do self._t[i] = nil end end
function ListH:resize(n) local a = self._t; for i = #a, n + 1, -1 do a[i] = nil end for i = #a + 1, n do a[i] = {} end end
function ListH:list() local o = {}; for i, v in ipairs(self._t) do o[i] = v end return o end
local function listHandle(t) return setmetatable({ _t = t }, ListH) end

local StructH = {}
StructH.__index = function(t, k)
  local v = StructH[k]; if v ~= nil then return v end
  return StructH.get(t, k)
end
StructH.__newindex = function(t, k, v) StructH.set(t, k, v) end
function StructH:get(k)
  local v = rawget(self, "_t")[k]
  if type(v) == "table" and getmetatable(v) == nil then
    if #v > 0 then return listHandle(v) end
    return setmetatable({ _t = v }, StructH)
  end
  return v
end
function StructH:set(k, v) rawget(self, "_t")[k] = copyval(v) end
function StructH:members() local o = {}; for k in pairs(rawget(self, "_t")) do o[#o + 1] = k end table.sort(o); return o end
StructH.list = StructH.members
structOf = function(t) return setmetatable({ _t = t }, StructH) end
function StructH:array(k) return listHandle(rawget(self, "_t")[k]) end
function StructH:struct(k) return setmetatable({ _t = rawget(self, "_t")[k] }, StructH) end

function Obj:get(k)
  alive(self)
  local sim = self._sim
  local base, idx = tostring(k):match("^(.-)%[(%d+)%]$")
  local v
  if base then local a = self.props[base]; v = type(a) == "table" and a[tonumber(idx) + 1] or nil
  else v = self.props[k] end
  if v == nil then
    local owners = Sim.PROP_OWNERS[k]
    if owners then
      local has = false
      for _, oc in ipairs(owners) do if Sim.isAClass(self._class, oc) then has = true; break end end
      if not has then error("no property " .. tostring(k) .. " on " .. self._class, 2) end
    end
  end
  if v == nil and sim then sim:_miss("get", self._class .. "." .. tostring(k)) end
  if type(v) == "function" then return v(self) end
  return copyval(v)
end
function Obj:set(k, v)
  alive(self)
  local base, idx = tostring(k):match("^(.-)%[(%d+)%]$")
  if base then self.props[base] = self.props[base] or {}; self.props[base][tonumber(idx) + 1] = copyval(v)
  else self.props[k] = copyval(v) end
  local sim = self._sim
  if sim then sim.writes = sim.writes + 1; if sim.journal then sim.journal[#sim.journal + 1] = { obj = self, key = k, value = v, mod = sim.cur } end end
end
-- an unknown list property is an empty list (and counted in s.misses.get); opts.strictProps makes it an error like the game
function Obj:list(k)
  alive(self)
  local v = self.props[k]
  if v == nil then
    if self._sim and self._sim.opts.strictProps then error("no list property " .. tostring(k) .. " on " .. self._class, 2) end
    if self._sim then self._sim:_miss("get", self._class .. "." .. tostring(k)) end
    return {}
  end
  local o = {}; for i, x in ipairs(v) do o[i] = x end return o
end
function Obj:array(k)
  alive(self)
  if self._sim and not self._sim.opts.structs then error("list handles need Structs=1", 2) end
  local v = self.props[k]
  if type(v) ~= "table" then
    if self._sim and self._sim.opts.strictProps then error("no list property " .. tostring(k) .. " on " .. self._class, 2) end
    if self._sim then self._sim:_miss("get", self._class .. "." .. tostring(k)) end
    v = {}; self.props[k] = v
  end
  return listHandle(v)
end
function Obj:struct(k)
  alive(self)
  if self._sim and not self._sim.opts.structs then error("struct handles need Structs=1", 2) end
  local v = self.props[k]; if type(v) ~= "table" then error("no struct property " .. tostring(k) .. " on " .. self._class, 2) end
  return setmetatable({ _t = v }, StructH)
end
function Obj:isA(c) alive(self); return isAClass(self._class, c) end
function Obj:name() alive(self); return self._path:match("[^.]+$") end
function Obj:class() alive(self); return self._class end
function Obj:path() alive(self); return self._path end
function Obj:id() alive(self); return self._id end
function Obj:destroy() rawset(self, "_dead", true); if self._sim then self._sim:_unregister(self) end end
Obj.__tostring = function(o) return o._class .. "'" .. o._path .. "'" end
-- the loader's __eq compares the object address; two handles of one object are equal
Obj.__eq = function(a, b) return rawget(a, "_id") == rawget(b, "_id") end

-- ------------------------------------------------------------------ construction
Sim.isAClass = isAClass
function Sim.new(opts)
  opts = opts or {}
  local s = setmetatable({}, Sim)
  s.opts = {
    mode = opts.mode or "single", modsDir = opts.modsDir, mods = opts.mods, off = opts.off or {}, seed = opts.seed or 1,
    structs = opts.structs ~= false, bridge = opts.bridge or false, budget = opts.budget or 0.1, loadBudget = opts.loadBudget or 1.0,
    world = opts.world ~= false, strictProps = opts.strictProps, extraGlobals = opts.extraGlobals, journal = opts.journal, proxy = opts.proxy,
    quiet = opts.quiet ~= false,
  }
  s.now = 100.0           -- virtual seconds (forge.time)
  s.frames = 0
  s.objects, s.byPath = {}, {}
  s.hooks, s.cmds, s.tickFns, s.timers = {}, {}, {}, {}
  s.dupes = {}
  s.isAClass = isAClass
  s.rnd = function(a, b) return math.random(a, b) end
  s.nextTimer = 1
  s.settingsRaw = {}
  s.logs, s.errs, s.errSeq = {}, {}, 0
  s.misses = { get = {}, call = {} }
  s.calls = {}            -- "Class.Function" -> count of forge.call
  s.callLog = {}          -- the last 200 forge.call records { obj, fn, args }
  s.writes = 0
  s.stats = {}            -- mod -> { calls, errors, allCalls, cpu, frameCpu, hooks, ticks }
  s.allByMinute = {}      -- mod -> { [minute] = n }
  s.files = { replays = {}, waves = {}, bosses = {}, heroes = {}, bridge = {} }
  s.data = opts.data or {} -- "mod-key" -> serialized text (forge.store); pass the data of an earlier Sim to simulate a restart
  s.loadInfo = {}
  s.guard = { disabled = {}, history = {} }
  s.netdriver = "steam"
  s.cur = "forge"
  s.loading = false
  s.classFuncs = {}       -- class -> fn -> function(obj, ...)
  if opts.journal then s.journal = {} end
  return s
end

-- ------------------------------------------------------------------ logging, errors, statistics
function Sim:_stat(mod)
  local st = self.stats[mod]
  if not st then st = { calls = 0, errors = 0, allCalls = 0, cpu = 0, frameCpu = 0, hooks = 0, ticks = 0, commands = 0 }; self.stats[mod] = st end
  return st
end
function Sim:_log(text) self.logs[#self.logs + 1] = { mod = self.cur, text = text, t = self.now }; if not self.opts.quiet then io_.stdout:write("[" .. self.cur .. "] " .. text .. "\n") end end
function Sim:_miss(kind, name) local m = self.misses[kind]; m[name] = (m[name] or 0) + 1 end
function Sim:logText(pattern) local o = {}; for _, l in ipairs(self.logs) do if not pattern or l.text:find(pattern) then o[#o + 1] = l.text end end return table.concat(o, "\n") end
function Sim:logged(pattern, plain) for _, l in ipairs(self.logs) do if l.text:find(pattern, 1, plain) then return true end end return false end
function Sim:clearLogs() self.logs = {} end
function Sim:errors(mod) local o = {}; for _, e in ipairs(self.errs) do if not mod or e.mod == mod then o[#o + 1] = e end end return o end
function Sim:clearErrors() self.errs = {} end

-- run mod code the way CallLua does: attributed to a mod, errors caught and counted, a CPU budget
function Sim:_run(mod, what, fn, ...)
  local prev, prevCharged = self.cur, self.charged
  -- a console command runs under the name "command <name>" for forge.store/recall and the log (like the loader), but its cost belongs to the mod
  self.cur = self.runAs or mod; self.runAs = nil
  self.charged = mod
  local st = self:_stat(mod)
  st.calls = st.calls + 1
  local t0 = clock_()
  local limit = (self.loading and self.opts.loadBudget or self.opts.budget)
  local prevHook, prevMask, prevCount = debug_.gethook()
  local deadline = t0 + limit
  debug_.sethook(function() if clock_() > deadline then debug_.sethook(); error("the mod ran too long (stopped)", 0) end end, "", 20000)
  local res = table.pack(pcall(fn, ...))
  if prevHook then debug_.sethook(prevHook, prevMask, prevCount) else debug_.sethook() end
  local took = clock_() - t0
  st.cpu = st.cpu + took
  self.cur, self.charged = prev, prevCharged
  if not res[1] then
    st.errors = st.errors + 1
    self.errSeq = self.errSeq + 1
    local msg = tostring(res[2])
    self.errs[#self.errs + 1] = { seq = self.errSeq, mod = mod, msg = msg:sub(1, 400), what = what, t = self.now }
    self:_log("Mod " .. mod .. ": error in " .. what .. ": " .. msg)
    return false, res[2]
  end
  return true, table.unpack(res, 2, res.n)
end

-- ------------------------------------------------------------------ objects & world
function Sim:new_obj(class, props, opts)
  opts = opts or {}
  nextId = nextId + 0x40
  local o = setmetatable({ _class = class, _id = nextId, props = props or {}, funcs = opts.funcs or {}, _sim = self }, Obj)
  o._path = opts.path or ("Test." .. class .. "_" .. (nextId - 0x10000000) // 0x40)
  if opts.register ~= false then self.objects[#self.objects + 1] = o; self.byPath[o._path:lower()] = self.byPath[o._path:lower()] or o end
  return o
end
-- an archetype/template: findable with forge.find but never returned by forge.all
function Sim:template(path, class, props) local o = self:new_obj(class, props, { path = path, register = false }); self.byPath[path:lower()] = o; o._template = true; return o end
function Sim:_unregister(o)
  for i = #self.objects, 1, -1 do if self.objects[i] == o then table.remove(self.objects, i) end end
end
-- a class function; with params (a list of argument names) the function runs through the hooks when a mod calls it with forge.call, like in the game
function Sim:defineFunc(class, fn, impl, params) self.classFuncs[class] = self.classFuncs[class] or {}; self.classFuncs[class][fn] = impl; if params then self.funcParams = self.funcParams or {}; self.funcParams[class .. "." .. fn] = params end end
function Sim:all(class)
  local o = {}
  for _, x in ipairs(self.objects) do if not rawget(x, "_dead") and isAClass(x._class, class) then o[#o + 1] = x end end
  return o
end
function Sim:first(class) return self:all(class)[1] end

-- ------------------------------------------------------------------ hooks / firing
local function hookKey(name)
  local t = tostring(name):lower()
  local dot = t:match("^.*()%.")
  local cls, fn
  if dot then cls, fn = t:sub(1, dot - 1), t:sub(dot + 1) else cls, fn = "", t end
  if cls == "*" then cls = "" end
  return cls, fn
end
local function newCall(self_, name, args, state)
  local c = {}
  function c:get(k) local v = args[k]; return copyval(v) end
  function c:set(k, v) args[k] = copyval(v); state.changed[k] = true end
  function c:list(k) local o = {}; for i, v in ipairs(args[k] or {}) do o[i] = v end return o end
  function c:block(r) state.blocked = true; state.result = r end
  function c:self() return self_ end
  function c:name() return name end
  return c
end

-- fire("Class.Function", selfObj, args [, original]) -> { blocked=, result=, args= }
-- before-hooks (forge.hook) run first; if none blocked, `original(self, args)` (optional) runs; then after-hooks (forge.after).
function Sim:fire(name, self_, args, original)
  args = args or {}
  local cls, fn = hookKey(name)
  local state = { blocked = false, changed = {} }
  local function run(post)
    for _, h in ipairs(self.hooks) do
      if h.post == post and h.fn == fn and (h.cls == "" or h.cls == cls) then
        self:_run(h.mod, "a hook (" .. name .. ")", h.f, newCall(self_, name, args, state))
        if not post and state.blocked then break end
      end
    end
  end
  run(false)
  if not state.blocked and original then local ok, r = pcall(original, self_, args); if ok then state.result = r end end
  run(true)
  return { blocked = state.blocked, result = state.result, args = args, changed = state.changed }
end
function Sim:hookCount(name, post)
  local cls, fn = hookKey(name); local n = 0
  for _, h in ipairs(self.hooks) do if h.fn == fn and (h.cls == "" or h.cls == cls) and (post == nil or h.post == post) then n = n + 1 end end
  return n
end
function Sim:hookedBy(name) local cls, fn = hookKey(name); local o = {}; for _, h in ipairs(self.hooks) do if h.fn == fn and (h.cls == "" or h.cls == cls) then o[#o + 1] = h.mod end end return o end

function Sim:cmd(line)
  local name, args = line:match("^(%S+)%s*(.*)$")
  if not name then return false end
  name = name:lower()
  local c = self.cmds[name]
  if not c then return false, "unknown command" end
  self.runAs = "command " .. name
  local ok, err = self:_run(c.mod, "a command (" .. name .. ")", c.f, args)
  return ok, err
end

-- ------------------------------------------------------------------ time
function Sim:_runTimers()
  local now = self.now
  local n = #self.timers
  for i = 1, n do
    local t = self.timers[i]
    if t and not t.dead and t.due <= now then
      if t.every > 0 then t.due = now + t.every else t.dead = true end
      self:_run(t.mod, "a timer", t.f)
    end
  end
  local keep = {}
  for _, t in ipairs(self.timers) do if not t.dead then keep[#keep + 1] = t end end
  self.timers = keep
end
function Sim:frame(dt, render)
  dt = dt or 1 / 30
  self.now = self.now + dt
  self.frames = self.frames + 1
  local wi = self.w and self.w.wi
  if wi then wi.props.TimeSeconds = (wi.props.TimeSeconds or 0) + dt end
  self:_runTimers()
  for _, t in ipairs(self.tickFns) do self:_run(t.mod, "a tick", t.f, dt) end
  if render ~= false and self.w and self.w.canvas then self:render() end
end
function Sim:render()
  local cv = self.w.canvas
  cv.draws = {}
  self:fire("DunDefViewportClient.PostRender", self.w.viewport, { Canvas = cv })
  self:fire("DunDefHUD.PostRender", self.w.hud, { Canvas = cv })
  self.lastDraws = cv.draws
end
-- advance virtual time by `seconds` in frames of `dt` (default 1/30 s). opts.render=false skips PostRender hooks.
function Sim:advance(seconds, opts)
  opts = opts or {}
  local dt = opts.dt or (1 / 30)
  local n = math.max(1, math.floor(seconds / dt + 0.5))
  for _ = 1, n do self:frame(dt, opts.render) end
end
function Sim:timerCount() local n = 0; for _, t in ipairs(self.timers) do if not t.dead then n = n + 1 end end return n end

-- ------------------------------------------------------------------ the forge table
local function serialize(v, depth, out)
  if depth > 8 or #out[1] > 262144 then return false end
  local t = type(v)
  if t == "nil" then out[1] = out[1] .. "nil"
  elseif t == "boolean" then out[1] = out[1] .. tostring(v)
  elseif t == "number" then out[1] = out[1] .. (math.type(v) == "integer" and string.format("%d", v) or string.format("%.17g", v))
  elseif t == "string" then out[1] = out[1] .. string.format("%q", v)
  elseif t == "table" and getmetatable(v) == nil then
    out[1] = out[1] .. "{"
    for k, x in pairs(v) do
      if type(k) ~= "string" and type(k) ~= "number" then return false end
      out[1] = out[1] .. "["
      if not serialize(k, depth + 1, out) then return false end
      out[1] = out[1] .. "]="
      if not serialize(x, depth + 1, out) then return false end
      out[1] = out[1] .. ","
    end
    out[1] = out[1] .. "}"
  else return false end
  return true
end

function Sim:_makeForge()
  local sim = self
  local F = {}
  local function needLoading() if not sim.loading then error("register hooks, commands and per-frame code at the top of the file, not while the game runs", 3) end end
  function F.log(...)
    local t = table.pack(...); local p = {}
    for i = 1, t.n do p[i] = tostring(t[i]) end
    sim:_log(table.concat(p, " "))
  end
  local function addHook(post) return function(name, f)
    needLoading()
    if type(name) ~= "string" then error("bad argument #1 to 'hook' (string expected)", 2) end
    if type(f) ~= "function" then error("bad argument #2 to 'hook' (function expected)", 2) end
    local cls, fn = hookKey(name)
    sim.hooks[#sim.hooks + 1] = { cls = cls, fn = fn, post = post, f = f, mod = sim.cur, name = name }
    sim:_stat(sim.cur).hooks = sim:_stat(sim.cur).hooks + 1
  end end
  F.hook, F.after = addHook(false), addHook(true)
  function F.command(name, f)
    needLoading()
    if type(name) ~= "string" then error("bad argument #1 to 'command' (string expected)", 2) end
    if type(f) ~= "function" then error("bad argument #2 to 'command' (function expected)", 2) end
    local prev = sim.cmds[name:lower()]
    if prev and prev.mod ~= sim.cur then sim.dupes[#sim.dupes + 1] = { cmd = name:lower(), first = prev.mod, second = sim.cur } end
    sim.cmds[name:lower()] = { f = f, mod = sim.cur, name = name }
    sim:_stat(sim.cur).commands = sim:_stat(sim.cur).commands + 1
  end
  function F.tick(f)
    needLoading()
    if type(f) ~= "function" then error("bad argument #1 to 'tick' (function expected)", 2) end
    sim.tickFns[#sim.tickFns + 1] = { f = f, mod = sim.cur }
    sim:_stat(sim.cur).ticks = sim:_stat(sim.cur).ticks + 1
  end
  function F.all(cls)
    if type(cls) ~= "string" then error("bad argument #1 to 'all' (string expected)", 2) end
    local who = sim.charged or sim.cur
    local st = sim:_stat(who); st.allCalls = st.allCalls + 1
    local m = math.floor((sim.now - sim.startTime) / 60)
    local b = sim.allByMinute[who]; if not b then b = {}; sim.allByMinute[who] = b end
    b[m] = (b[m] or 0) + 1
    return sim:all(cls)
  end
  function F.find(path)
    if type(path) ~= "string" then error("bad argument #1 to 'find' (string expected)", 2) end
    local o = sim.byPath[path:lower()]
    if o and rawget(o, "_dead") then return nil end
    return o
  end
  local function doCall(x)
    return function(o, fn, ...)
      if x and not sim.opts.structs then error("forge.callx needs Structs=1", 2) end
      if getmetatable(o) ~= Obj then error("bad argument #1 to 'call' (a game object expected)", 2) end
      alive(o)
      local key = o._class .. "." .. tostring(fn)
      sim.calls[key] = (sim.calls[key] or 0) + 1
      local rec = { obj = o, fn = fn, args = table.pack(...) }
      sim.callLog[#sim.callLog + 1] = rec; if #sim.callLog > 200 then table.remove(sim.callLog, 1) end
      local impl = o.funcs[fn]
      local owner
      if not impl then
        local c = o._class
        while c and not impl do impl = sim.classFuncs[c] and sim.classFuncs[c][fn]; if impl then owner = c end c = PARENTS[c] end
      end
      if not impl then sim:_miss("call", key); return nil end
      local params = owner and sim.funcParams and sim.funcParams[owner .. "." .. fn]
      if params then
        local args, n = {}, select("#", ...)
        local given = table.pack(...)
        for i, p in ipairs(params) do args[p] = given[i] end
        local r = sim:fire(owner .. "." .. fn, o, args, function(self_, a) local pos = {}; for i, p in ipairs(params) do pos[i] = a[p] end return impl(self_, table.unpack(pos, 1, #params)) end)
        return r.result
      end
      return impl(o, ...)
    end
  end
  F.call, F.callx = doCall(false), doCall(true)
  function F.crashtest() error("forge.crashtest needs CrashTest=1 in forge.ini", 2) end
  local function addTimer(rep) return function(secs, f)
    secs = tonumber(secs); if not secs then error("bad argument #1 to 'timer' (number expected)", 2) end
    if type(f) ~= "function" then error("bad argument #2 to 'timer' (function expected)", 2) end
    if secs < 0.01 then secs = 0.01 end
    if sim:timerCount() >= 500 then error("too many timers", 2) end
    local id = sim.nextTimer; sim.nextTimer = id + 1
    sim.timers[#sim.timers + 1] = { id = id, due = sim.now + secs, every = rep and secs or 0, f = f, mod = sim.cur, dead = false }
    return id
  end end
  F.timer, F.every = addTimer(false), addTimer(true)
  function F.cancel(id) for _, t in ipairs(sim.timers) do if t.id == id then t.dead = true end end end
  function F.time() return sim.now end
  function F.cursor() return { x = 512, y = 384, w = 1024, h = 768, focused = true, visible = true } end
  function F.describe() return {} end
  function F.netdriver(w)
    if w == nil then return sim.netdriver end
    if w ~= "ip" and w ~= "steam" then error("forge.netdriver: use \"ip\" or \"steam\"", 2) end
    sim.netdriver = w; return w
  end
  local function dataKey(key)
    key = tostring(key)
    if not key:match("^[%w_%-]+$") then error("stored names may use letters, digits, - and _ only", 3) end
    if #key == 0 or #key > 60 then error("bad stored name", 3) end
    return (sim.cur:gsub("[^%w_%-]", "")) .. "-" .. key
  end
  function F.store(key, value)
    local k = dataKey(key)
    if value == nil then error("bad argument #2 to 'store' (value expected)", 2) end
    local out = { "return " }
    if not serialize(value, 0, out) then error("only numbers, text, booleans and tables of them can be stored (up to 256 KB)", 2) end
    sim.data[k] = out[1]
  end
  function F.recall(key, default)
    local text = sim.data[dataKey(key)]
    if not text then return default end
    local f = load_(text, "=stored", "t", {})
    if not f then return default end
    local ok, v = pcall(f)
    if not ok then return default end
    return v
  end
  -- files
  local AREAS = {
    replays = { w = true, r = true, cap = 8 << 20, max = 64, lower = false, remove = true },
    waves = { w = false, r = true, cap = 2 << 20, max = 40, lower = true },
    bosses = { w = true, r = true, cap = 256 << 10, max = 40, lower = true, remove = true },
    heroes = { w = true, r = true, cap = 256 << 10, max = 40, lower = true, remove = true },
    bridge = { w = true, r = true, cap = 512 << 10, max = 20, lower = true },
  }
  local function pick(area, writing)
    local a = AREAS[area]
    if not a then error("forge.fs: unknown area '" .. tostring(area) .. "' (replays, waves, bosses, heroes or bridge)", 3) end
    if writing and not a.w then error("forge.fs: the " .. area .. " folder is read-only for mods", 3) end
    return a
  end
  local function fname(area, a, name, writing)
    name = tostring(name)
    if #name == 0 or #name > a.max then error("forge.fs: bad file name", 3) end
    if not name:match("^[%w_%-]+$") or (a.lower and name:match("%u")) then error("forge.fs: file names may use letters, digits, - and _ only", 3) end
    if area == "bridge" then
      if writing and name ~= "perf" and name ~= "selftest" and name ~= "mp" then error("forge.fs: only perf, selftest and mp may be written to the bridge folder", 3) end
      if not writing and name ~= "modset" then error("forge.fs: only modset can be read from the bridge folder", 3) end
    end
    return name
  end
  F.fs = {}
  function F.fs.write(area, name, text)
    local a = pick(area, true); name = fname(area, a, name, true)
    if type(text) ~= "string" then error("bad argument #3 to 'write' (string expected)", 2) end
    if #text > a.cap then return nil, "the text is too large" end
    if area == "bridge" and not sim.opts.bridge then return nil, "the bridge folder is only written while Bridge=1" end
    sim.files[area][name] = { text = text, time = os_.time(), seq = (sim.fileSeq or 0) + 1 }; sim.fileSeq = (sim.fileSeq or 0) + 1
    return true
  end
  function F.fs.read(area, name)
    local a = pick(area, false); name = fname(area, a, name, false)
    if area == "bridge" and not sim.opts.bridge then return nil, "the bridge folder is only read while Bridge=1" end
    local f = sim.files[area][name]
    return f and f.text or nil
  end
  function F.fs.list(area)
    local a = pick(area, false)
    if area == "bridge" then error("forge.fs.list does not work on the bridge folder", 2) end
    local o = {}
    for n, f in pairs(sim.files[area]) do o[#o + 1] = { name = n, size = #f.text, time = f.time, seq = f.seq } end
    table.sort(o, function(x, y) if x.seq ~= y.seq then return x.seq > y.seq end return x.name > y.name end)
    for _, e in ipairs(o) do e.seq = nil end
    return o
  end
  function F.fs.remove(area, name)
    local a = pick(area, true)
    if not a.remove then error("forge.fs.remove only works in the replays, bosses and heroes folders", 2) end
    name = fname(area, a, name, true)
    local had = sim.files[area][name] ~= nil; sim.files[area][name] = nil; return had
  end
  -- perf / mods / guard
  F.perf = {}
  function F.perf.snapshot(reset)
    local frames = math.max(1, sim.frames - (sim.perfFrames0 or 0))
    local mods, total = {}, 0
    for name, st in pairs(sim.stats) do
      local avg = st.cpu * 1000 / frames; total = total + avg
      mods[#mods + 1] = { name = name, avgMs = avg, maxMs = avg, hooks = st.hooks, ticks = st.ticks, calls = st.calls, drawCalls = 0, errors = st.errors, allCalls = st.allCalls, allMs = 0 }
    end
    table.sort(mods, function(a, b) return a.avgMs > b.avgMs end)
    local r = { uptime = sim.now - sim.startTime, window = sim.now - (sim.perfT0 or sim.startTime), frames = frames, frameMs = 33.3, fps = 30, totalMs = total, mods = mods }
    if reset then sim.perfFrames0 = sim.frames; sim.perfT0 = sim.now end
    return r
  end
  function F.perf.errors(since)
    local o = {}
    for _, e in ipairs(sim.errs) do if e.seq > (since or 0) then o[#o + 1] = { seq = e.seq, mod = e.mod, msg = e.msg:sub(1, 200), t = e.t - sim.startTime } end end
    return o
  end
  function F.mods() local o = {}; for i, m in ipairs(sim.loadInfo) do o[i] = copyval(m) end return o end
  F.guard = {}
  function F.guard.status() return { enabled = true, lastGood = 0, note = "", disabled = copyval(sim.guard.disabled), history = copyval(sim.guard.history) } end
  function F.guard.restore(who)
    local n = 0
    for i = #sim.guard.disabled, 1, -1 do if who == "all" or sim.guard.disabled[i].mod == who then table.remove(sim.guard.disabled, i); n = n + 1 end end
    return n
  end
  function F.guard.disable(mod)
    if type(mod) ~= "string" or not mod:match("^[%w_%-%.]+$") or mod == "crashguard" then error("forge.guard.disable: not a mod name that can be switched off", 2) end
    for _, d in ipairs(sim.guard.disabled) do if d.mod == mod then return false end end
    sim.guard.disabled[#sim.guard.disabled + 1] = { mod = mod, time = os_.time(), reason = "switched off by command", crash = "" }
    return true
  end
  -- settings: the natives; the Lua part is the loader's own code
  F.settings = {
    _get = function(mod, key) local m = sim.settingsRaw[mod]; return m and m[key] end,
    _set = function(mod, key, v) sim.settingsRaw[mod] = sim.settingsRaw[mod] or {}; sim.settingsRaw[mod][key] = v end,
    _keys = function(mod)
      local o = {}
      if mod == nil then for k, kv in pairs(sim.settingsRaw) do if next(kv) then o[#o + 1] = k end end
      else for k in pairs(sim.settingsRaw[mod] or {}) do o[#o + 1] = k end end
      table.sort(o); return o
    end,
  }
  return F
end

function Sim:_preludeText()
  local candidates = { self.opts.proxy, os_.getenv("LUASIM_PROXY"), HERE .. "../../loader/proxy.cpp", HERE .. "../loader/proxy.cpp" }
  for _, p in ipairs(candidates) do
    if p then
      local t = readFile(p)
      local pre = t and t:match('SettingsPrelude = R"LUA%((.-)%)LUA";')
      if pre then return pre, p end
    end
  end
  return readFile(HERE .. "settings_prelude.lua"), "vendored"
end

-- ------------------------------------------------------------------ install / uninstall of the global state
local REMOVED = { "io", "debug", "require", "dofile", "loadfile", "load", "collectgarbage", "package", "arg" }
local KEEP_OS = { time = true, clock = true, date = true }

function Sim:_snapshotGlobals()
  local snap = { globals = {}, libs = {} }
  for k, v in pairs(_G) do snap.globals[k] = v end
  for _, lib in ipairs({ "string", "table", "math", "utf8", "coroutine", "os" }) do
    local t = _G[lib]
    if type(t) == "table" then local c = {}; for k, v in pairs(t) do c[k] = v end snap.libs[lib] = c end
  end
  return snap
end

function Sim:install()
  if Sim.active then error("luasim: another Sim is installed (call :close() on it first)") end
  Sim.active = self
  self.startTime = self.now
  self.pristine = self:_snapshotGlobals()
  self.removed = {}
  for _, k in ipairs(REMOVED) do self.removed[k] = _G[k]; _G[k] = nil end
  self.removedOs = {}
  local safeOs = {}
  for k, v in pairs(os_) do if KEEP_OS[k] then safeOs[k] = v else self.removedOs[k] = v end end
  self.realOs = _G.os; _G.os = safeOs
  self.safeOs = safeOs
  math.randomseed(self.opts.seed)
  local F = self:_makeForge()
  self.forge = F
  _G.forge = F
  _G.print = F.log
  self.afterLibs = nil
  -- the loader's own Lua half of forge.settings
  local pre, src = self:_preludeText()
  self.preludeSource = src
  local f, err = load_(pre, "=settings", "t", _G)
  if not f then error("luasim: the settings prelude does not compile: " .. tostring(err)) end
  f()
  -- remember what mods asked for (before the loader normalizes it), for the settings checks
  self.rawDecls = {}
  local S, origDeclare, sim = _G.forge.settings, _G.forge.settings.declare, self
  S.declare = function(mod, defs, opts)
    local list = {}
    if type(defs) == 'table' then
      for k, d in pairs(defs) do
        if type(k) == 'string' then local c = type(d) == 'table' and copyval(d) or { default = d }; c.key = k; list[#list + 1] = c
        elseif type(d) == 'table' and type(d.key) == 'string' then list[#list + 1] = copyval(d) end
      end
    end
    sim.rawDecls[#sim.rawDecls + 1] = { mod = mod, owner = sim.cur, list = list, opts = opts }
    return origDeclare(mod, defs, opts)
  end
  self.baseline = self:_snapshotGlobals()   -- state after the loader's own setup: mods are compared against this
  if self.opts.world then
    require_("world").build(self)
  end
end

function Sim:close()
  if Sim.active ~= self then return end
  -- put the global state back
  for k in pairs(_G) do if self.pristine.globals[k] == nil then _G[k] = nil end end
  for k, v in pairs(self.pristine.globals) do if _G[k] ~= v then _G[k] = v end end
  for lib, saved in pairs(self.pristine.libs) do
    local t = _G[lib]
    if type(t) == "table" then
      for k in pairs(t) do if saved[k] == nil then t[k] = nil end end
      for k, v in pairs(saved) do t[k] = v end
    end
  end
  Sim.active = nil
  self.closed = true
end

-- globals the mods created or changed, compared with the state after install: { added = {names}, changed = {names}, libs = {"string.foo"} }
function Sim:globalDiff()
  local d = { added = {}, changed = {}, libs = {} }
  for k, v in pairs(_G) do
    if self.baseline.globals[k] == nil then d.added[#d.added + 1] = tostring(k)
    elseif self.baseline.globals[k] ~= v then d.changed[#d.changed + 1] = tostring(k) end
  end
  for lib, saved in pairs(self.baseline.libs) do
    local t = _G[lib]
    if type(t) == "table" then
      for k, v in pairs(t) do if saved[k] ~= v then d.libs[#d.libs + 1] = lib .. "." .. tostring(k) end end
      for k in pairs(saved) do if t[k] == nil then d.libs[#d.libs + 1] = lib .. "." .. tostring(k) .. " (removed)" end end
    end
  end
  table.sort(d.added); table.sort(d.changed); table.sort(d.libs)
  return d
end

-- ------------------------------------------------------------------ loading mods
-- directory listing without lfs: via the host's `ls`/`dir` is not allowed in CI portably, so the node runner passes a file list, or the
-- caller names the mods. s:load{ files = { {name=, path=}, ... } } or s:load() with opts.mods = list of {name=, path=}.
function Sim:load(arg)
  if not Sim.active then self:install() end
  local list = (arg and arg.files) or self.opts.mods
  if not list then
    if not self.opts.modsDir then error("luasim: give modsDir plus a mods list (the runner passes it) or opts.mods") end
    error("luasim: opts.mods is required (list of { name=, path= }); use Sim.listMods(dir) to build it")
  end
  self.loading = true
  for _, m in ipairs(list) do
    local info = { name = m.name, state = "loaded", hooks = 0, ticks = 0, commands = 0, loadMs = 0 }
    if self.opts.off[m.name] then info.state = "off"
    else
      local code = m.code or readFile(m.path)
      self.cur = m.name
      local before = self:_stat(m.name)
      local h0, t0, c0 = before.hooks, before.ticks, before.commands
      local t = clock_()
      local fn, lerr = load_(code or "", "@" .. m.name .. ".lua", "t", _G)
      if not fn then
        info.state = "failed"; info.error = tostring(lerr):sub(1, 300)
        self:_log("Mod " .. m.name .. " failed to load: " .. tostring(lerr))
      else
        local ok, err = self:_run(m.name, "loading", fn)
        if not ok then info.state = "failed"; info.error = tostring(err):sub(1, 300); self:_log("Mod " .. m.name .. " failed to load: " .. tostring(err)) end
      end
      info.loadMs = (clock_() - t) * 1000
      local st = self:_stat(m.name)
      info.hooks, info.ticks, info.commands = st.hooks - h0, st.ticks - t0, st.commands - c0
      -- the loader counts a failed mod's earlier registrations too (they stay registered); we keep them as well
      self.cur = "forge"
    end
    self.loadInfo[#self.loadInfo + 1] = info
    self.loaded = self.loaded or {}
    self.loaded[m.name] = info
  end
  self.loading = false
  return self.loadInfo
end

-- the mod list of a directory: the runner (node) passes it as a text file, one path per line, because plain Lua has no directory listing.
-- Sim.listMods{ file = "list.txt" } -> { {name=, path=}, ... } sorted by file name (the loader's FindFirstFile order is by name).
function Sim.listMods(listFile)
  local out = {}
  local f = io_.open(listFile, "rb")
  if not f then error("luasim: cannot read mod list " .. tostring(listFile)) end
  for line in f:lines() do
    line = line:gsub("\r$", "")
    if line ~= "" then
      local name = line:match("([^/\\]+)%.lua$")
      if name then out[#out + 1] = { name = name, path = line } end
    end
  end
  f:close()
  table.sort(out, function(a, b) return a.name:lower() < b.name:lower() end)
  return out
end

-- ------------------------------------------------------------------ settings helpers for tests
function Sim:setting(mod, key, value)
  if value == nil then return forge.settings.get(mod, key) end
  return forge.settings.set(mod, key, value)
end
-- seed a raw value as if it were in settings.ini (no checks, no change handlers)
function Sim:seedSetting(mod, key, v) self.settingsRaw[mod] = self.settingsRaw[mod] or {}; self.settingsRaw[mod][key] = v end

-- forge.all calls of one mod in the busiest virtual minute (and in total)
function Sim:allCallsPerMinute(mod)
  local b = self.allByMinute[mod]; if not b then return 0, 0 end
  local mx, tot = 0, 0
  for _, n in pairs(b) do tot = tot + n; if n > mx then mx = n end end
  return mx, tot
end

return Sim
