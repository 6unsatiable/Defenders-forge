-- Speedrun timer: a run clock with a split for every cleared wave, personal bests per level and difficulty, and a ghost (your best run, or the best of every wave) to compare against. Console: speedrun | speedrun splits | speedrun pbs | speedrun ghost pb|best|off | speedrun export | speedrun reset confirm
-- Needs: forgeprogress (run events), optional forgemenu (page); writes through forge.fs (area "replays") only when you ask for an export
-- The clock starts when the first combat phase of a level begins and stops at the victory. A level that ends any other way is a DNF (kept in the history, never a personal best). A best is kept
-- per category = level tag + difficulty + final wave number, so a shortened level never mixes with the full one. The mod only reads the game (nothing to restore) and works the same for a host
-- and on a multiplayer client no run is timed (checked in the game). The clock is the game's real time: pausing in a single-player game is not detected. Status: tested in the game (docs/feature-matrix.md).
local S = forge.settings
local MOD = "speedrun"
S.declare(MOD, {
  { key = "enabled", type = "bool", default = true, label = "Speedrun timer on", desc = "Off: nothing is timed or recorded (bests are kept)", group = "General" },
  { key = "hud", type = "bool", default = true, label = "Timer on screen", desc = "The run time, the wave and the difference to the ghost", group = "HUD" },
  { key = "hud_x", type = "int", default = 20, min = 0, max = 1100, step = 10, label = "Timer: across", desc = "Distance from the left edge", group = "HUD" },
  { key = "hud_y", type = "int", default = 470, min = 0, max = 740, step = 10, label = "Timer: down", desc = "Distance from the top edge", group = "HUD" },
  { key = "hud_scale", type = "number", default = 1.2, min = 0.5, max = 3, step = 0.1, label = "Timer: size", desc = "Text size", group = "HUD" },
  { key = "ghost", type = "choice", default = "pb", options = { "pb", "best", "off" }, label = "Ghost to compare with", desc = "pb: your best run. best: every wave at its best time (the sum of bests). off: no comparison", group = "Ghost" },
  { key = "min_waves", type = "int", default = 3, min = 1, max = 30, step = 1, label = "Fewest waves for a recorded run", desc = "Shorter wins are not recorded as a best", group = "Records" },
  { key = "keep_runs", type = "int", default = 12, min = 1, max = 50, step = 1, label = "Runs kept in the history", desc = "Newest first; bests are kept separately", group = "Records" },
  { key = "export_on_pb", type = "bool", default = false, label = "Export after a new best", desc = "Writes the bests file to the replays folder (forge.fs) every time a best is beaten", group = "Records" },
  { key = "flash", type = "bool", default = true, label = "Show messages", desc = "A message at a new best and at the end of a run", group = "General" },
}, { label = "Speedrun timer" })
local function opt(k) return S.get(MOD, k) end
local floor = math.floor
local function say(t) forge.log("SPEEDRUN: " .. t); if opt("flash") and ForgeMenu and ForgeMenu.flash then ForgeMenu.flash(t) end end

SpeedRun = SpeedRun or {}
function SpeedRun.format(secs, signed)
  secs = tonumber(secs) or 0
  local sign = ""
  if signed then sign = secs < 0 and "-" or "+" end
  secs = floor(math.abs(secs) * 10 + 0.5) / 10   -- round first: 59.96 reads 1:00.0, never 0:60.0
  local m = floor(secs / 60)
  local s = secs - m * 60
  if m > 0 then return string.format("%s%d:%04.1f", sign, m, s) end
  return string.format("%s%.1f", sign, s)
end
local fmt = SpeedRun.format

-- ------------------------------------------------------------------ records (stored from a timer: see MODDING.md "store")
local rec = forge.recall("records", nil) or {}
rec.pb = type(rec.pb) == "table" and rec.pb or {}          -- category -> { total, splits = { cumulative seconds per wave }, date, waves }
rec.seg = type(rec.seg) == "table" and rec.seg or {}       -- category -> { best seconds of wave 1, wave 2... }
rec.history = type(rec.history) == "table" and rec.history or {}
local dirty = false
local function touch() dirty = true end
forge.every(2, function() if dirty then dirty = false; forge.store("records", rec) end end)
function SpeedRun.records() return rec end
function SpeedRun.pb(cat) return rec.pb[cat] end

-- ------------------------------------------------------------------ the run
local cur            -- { cat, t0, splits = {}, waves, started, finished, dnf }
local function mapName()     -- a level started with the console has no campaign tag (seen live): then the map file names the category
  local w = ForgeNet and ForgeNet.first and ForgeNet.first("WorldInfo")
  if not w then return "" end
  local ok, n = pcall(forge.call, w, "GetMapName", true)
  return ok and type(n) == "string" and n or ""
end
local function catOf(run)
  local tag = tostring(run and run.tag or ""); if tag == "" then tag = mapName() end; if tag == "" then tag = "unknown" end
  return string.format("%s|d%d|w%d", tag, tonumber(run and run.diff) or 0, tonumber(run and run.final) or 0)
end
function SpeedRun.category() return cur and cur.cat end
function SpeedRun.current() return cur end
function SpeedRun.elapsed() if not (cur and cur.t0) then return 0 end return (cur.endT or forge.time()) - cur.t0 end
-- the ghost's cumulative split for wave n (nil when there is none)
function SpeedRun.ghostSplit(cat, n)
  local mode = opt("ghost")
  if mode == "off" or not cat then return nil end
  if mode == "pb" then local pb = rec.pb[cat]; return pb and pb.splits[n] or nil end
  local seg = rec.seg[cat]; if not seg or not seg[n] then return nil end
  local sum = 0
  for i = 1, n do if not seg[i] then return nil end sum = sum + seg[i] end
  return sum
end
function SpeedRun.delta()   -- seconds ahead (negative) or behind (positive) the ghost at the last split, nil when unknown
  if not (cur and #cur.splits > 0) then return nil end
  local n = #cur.splits
  local g = SpeedRun.ghostSplit(cur.cat, n)
  return g and (cur.splits[n] - g) or nil
end

local function onProgress(ev, fn) if Progress then Progress.on(ev, fn, MOD) else ProgressLater = ProgressLater or {}; table.insert(ProgressLater, { ev, fn, MOD }) end end
local function sanitize(cat) return (cat:gsub("[^%w_%-]", "_")) end
local function toJson(v, ind)
  local t = type(v)
  if t == "number" then return (string.format("%.3f", v):gsub("%.?0+$", "")) end
  if t == "boolean" then return tostring(v) end
  if t == "string" then return '"' .. (v:gsub('[%c"\\]', function(c) return string.format("\\u%04x", c:byte()) end)) .. '"' end
  if t == "table" then
    local parts = {}
    if #v > 0 or next(v) == nil then
      for _, x in ipairs(v) do parts[#parts + 1] = toJson(x) end
      return "[" .. table.concat(parts, ",") .. "]"
    end
    local keys = {}
    for k in pairs(v) do keys[#keys + 1] = tostring(k) end
    table.sort(keys)
    for _, k in ipairs(keys) do
      local x = v[k]; if x == nil then x = v[tonumber(k)] end   -- (not "a ~= nil and a or b": that turned false, a lost run's "victory", into null)
      parts[#parts + 1] = toJson(k) .. ":" .. toJson(x)
    end
    return "{" .. table.concat(parts, ",") .. "}"
  end
  return "null"
end
function SpeedRun.exportText() return toJson({ format = "defenders-forge-speedrun-1", pbs = rec.pb, segments = rec.seg, history = rec.history }) end
function SpeedRun.export()
  if not (forge.fs and forge.fs.write) then return false, "this loader has no forge.fs" end
  local ok, res, err = pcall(forge.fs.write, "replays", "speedrun_bests", SpeedRun.exportText())
  if not ok then return false, tostring(res) end
  if not res then return false, tostring(err or "the loader refused the file") end
  return true
end

onProgress("level", function(run)
  if cur and cur.started and not cur.finished then cur.dnf = true end
  cur = nil
end)
onProgress("runstart", function(run)
  if not opt("enabled") then cur = nil; return end
  cur = { cat = catOf(run), t0 = forge.time(), splits = {}, waves = 0, started = true }
end)
onProgress("wave", function(run, wave)
  if not (cur and cur.started and not cur.finished) then return end
  local t = forge.time() - cur.t0
  cur.splits[#cur.splits + 1] = t
  cur.waves = #cur.splits
  -- the category is known better by now (the level tag is read two seconds after the load): refresh it while still empty of a record
  cur.cat = catOf(run)
  local n = #cur.splits
  local prev = n > 1 and cur.splits[n - 1] or 0
  local segs = rec.seg[cur.cat]; if not segs then segs = {}; rec.seg[cur.cat] = segs end
  local seg = t - prev
  if not segs[n] or seg < segs[n] then segs[n] = seg; touch() end
  local d = SpeedRun.delta()
  say(string.format("wave %d: %s%s", n, fmt(t), d and ("  (" .. fmt(d, true) .. " vs " .. opt("ghost") .. ")") or ""))
end)
local function record(run, victory)
  if not (cur and cur.started and not cur.finished) then return end
  cur.finished = true; cur.won = victory and true or false; cur.endT = forge.time(); cur.cat = catOf(run)
  local total = cur.endT - cur.t0
  local entry = { cat = cur.cat, total = total, waves = #cur.splits, victory = victory and true or false, date = os.time() }
  table.insert(rec.history, 1, entry)
  while #rec.history > opt("keep_runs") do table.remove(rec.history) end
  touch()
  if not victory then say(string.format("run over after %s (not a finish: no best)", fmt(total))); return end
  if #cur.splits < opt("min_waves") then say(string.format("won in %s, but with fewer than %d waves it is not recorded", fmt(total), opt("min_waves"))); return end
  local pb = rec.pb[cur.cat]
  if not pb or total < pb.total then
    local old = pb and pb.total
    rec.pb[cur.cat] = { total = total, splits = cur.splits, date = os.time(), waves = #cur.splits }
    cur.newPb = true
    say(string.format("NEW BEST %s%s", fmt(total), old and (" (" .. fmt(total - old, true) .. ")") or " (first time)"))
    if opt("export_on_pb") then local ok, why = SpeedRun.export(); if not ok then forge.log("speedrun: export failed: " .. tostring(why)) end end
  else say(string.format("finished in %s (best %s, %s)", fmt(total), fmt(pb.total), fmt(total - pb.total, true))) end
end
onProgress("victory", function(run) record(run, true) end)
onProgress("gameover", function(run) record(run, false) end)
onProgress("runend", function(run, reason) if cur and cur.started and not cur.finished then record(run, false) end end)

-- ------------------------------------------------------------------ console and menu
local resetAt = 0
forge.command("speedrun", function(args)
  local a, rest = tostring(args or ""):match("^%s*(%S*)%s*(.-)%s*$"); a = a:lower()
  if a == "" or a == "status" then
    if not cur then return forge.log("speedrun: no run yet (the clock starts with the first wave)") end
    local pb = rec.pb[cur.cat]
    forge.log(string.format("speedrun %s: %s, %d wave(s) cleared%s%s", cur.cat, fmt(SpeedRun.elapsed()), cur.waves, cur.finished and "  (finished)" or "", pb and ("  best " .. fmt(pb.total)) or "  no best yet"))
  elseif a == "splits" then
    if not cur then return forge.log("speedrun: no run yet") end
    for i, t in ipairs(cur.splits) do
      local g = SpeedRun.ghostSplit(cur.cat, i)
      forge.log(string.format("  wave %2d  %s%s", i, fmt(t), g and ("   ghost " .. fmt(g) .. "  " .. fmt(t - g, true)) or ""))
    end
    if #cur.splits == 0 then forge.log("  (no wave cleared yet)") end
  elseif a == "pbs" or a == "bests" then
    local keys = {}; for k in pairs(rec.pb) do keys[#keys + 1] = k end; table.sort(keys)
    forge.log("speedrun bests: " .. #keys)
    for _, k in ipairs(keys) do forge.log(string.format("  %-40s %s  (%d waves)", k, fmt(rec.pb[k].total), rec.pb[k].waves or #rec.pb[k].splits)) end
  elseif a == "history" then
    forge.log("speedrun history: " .. #rec.history)
    for i, h in ipairs(rec.history) do forge.log(string.format("  %2d. %s  %s  %d waves  %s", i, fmt(h.total), h.victory and "won" or "DNF", h.waves or 0, h.cat)) end
  elseif a == "ghost" then
    if rest == "pb" or rest == "best" or rest == "off" then S.set(MOD, "ghost", rest) end
    forge.log("speedrun ghost: " .. opt("ghost"))
  elseif a == "export" then
    local ok, why = SpeedRun.export()
    forge.log(ok and "speedrun: bests written to the replays folder as speedrun_bests.json" or ("speedrun: export failed: " .. tostring(why)))
  elseif a == "reset" then
    if rest == "confirm" and forge.time() - resetAt < 30 then rec.pb, rec.seg, rec.history = {}, {}, {}; touch(); forge.log("speedrun: every best and the history are cleared")
    else resetAt = forge.time(); forge.log("speedrun reset clears every best: type 'speedrun reset confirm' within 30 seconds") end
  else forge.log("usage: speedrun [status|splits|pbs|history|ghost pb|best|off|export|reset confirm]") end
end)

local function onForgeMenu(fn) if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end end
onForgeMenu(function()
  ForgeMenu.page("Speedrun", function()
    local rows = {
      { label = function() return "Speedrun timer: " .. (opt("enabled") and "ON" or "off") end, enter = function() S.set(MOD, "enabled", not opt("enabled")) end },
      { label = function() return "Ghost: " .. opt("ghost") end, left = function() S.nudge(MOD, "ghost", -1) end, right = function() S.nudge(MOD, "ghost", 1) end, hint = function() return "pb = your best run, best = sum of the best waves" end },
      { label = function() return "Timer on screen: " .. (opt("hud") and "on" or "off") end, enter = function() S.set(MOD, "hud", not opt("hud")) end },
      { label = function() return cur and (fmt(SpeedRun.elapsed()) .. "  waves cleared: " .. cur.waves) or "No run yet" end, hint = function() return cur and cur.cat or "" end },
      { label = function() return "Export bests to the replays folder" end, enter = function() local ok, why = SpeedRun.export(); forge.log(ok and "speedrun: exported" or ("speedrun: export failed: " .. tostring(why))) end },
    }
    local keys = {}; for k in pairs(rec.pb) do keys[#keys + 1] = k end; table.sort(keys)
    for i = 1, math.min(#keys, 6) do local k = keys[i]; rows[#rows + 1] = { label = function() return "Best: " .. fmt(rec.pb[k] and rec.pb[k].total or 0) end, hint = function() return k end } end
    return rows
  end, { group = "Gameplay", info = "Run timer, splits and ghost" })
end)

-- ------------------------------------------------------------------ the timer on screen
local WHITE = { r = 1, g = 1, b = 1, a = 1 }
forge.after("DunDefViewportClient.PostRender", function(call)
  if not (opt("enabled") and opt("hud")) or not cur then return end
  if ForgeMenu and ForgeMenu.isOpen and ForgeMenu.isOpen() then return end
  local cv = call:get("Canvas"); if not cv then return end
  local base = forge.call(cv, "GetNudgedScaleTo768", 0.5) or 1
  local sc = base * opt("hud_scale")
  local x, y = opt("hud_x") * base, opt("hud_y") * base     -- (position does not move when the text size changes)
  forge.call(cv, "SetDrawColor", 245, 235, 190, 255); forge.call(cv, "SetPos", x, y)
  forge.call(cv, "DrawTextShadowed", fmt(SpeedRun.elapsed()) .. "  W" .. (cur.won and cur.waves or cur.waves + 1), false, sc, sc, false, false, WHITE, -1, -1, -1, -1)
  local d = SpeedRun.delta()
  if d then
    if d <= 0 then forge.call(cv, "SetDrawColor", 110, 230, 120, 255) else forge.call(cv, "SetDrawColor", 240, 110, 100, 255) end
    forge.call(cv, "SetPos", x, y + 18 * sc)
    forge.call(cv, "DrawTextShadowed", fmt(d, true), false, sc * 0.8, sc * 0.8, false, false, WHITE, -1, -1, -1, -1)
  end
end)
