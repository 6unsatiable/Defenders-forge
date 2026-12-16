-- New Game+: after a level is won, offer a harder, better paying next round (enemy health and damage grow per level, perk points grow too). Console: ng | ng accept | ng up|down | ng set <n> | ng off | ng rules
-- Needs: forgemult (ForgeMult owner "ngplus"), forgeprogress (run events), forgenet (host only); optional perks (bonus points), achievements (best level)
-- The NG+ level is kept between games. Enemy factors are applied by the HOST only (through ForgeMult, composed with chaos, boss events and the dashboard);
-- they are removed when NG+ is switched off, the level is set to 0, or a new level loads (the game resets its own values then). Rewards are only paid on the machine
-- that applied the factors, so a client cannot pick an easy level on the host's game and still be paid. Status: tested in the game (docs/feature-matrix.md).
local S = forge.settings
local MOD = "newgameplus"
S.declare(MOD, {
  { key = "enabled", type = "bool", default = true, label = "New Game+ on", desc = "Off: no factors, no offers (the saved level is kept). Host only: a client never changes enemies", group = "General" },
  { key = "hp_per", type = "number", default = 0.25, min = 0.05, max = 1, step = 0.05, label = "Enemy health + per level", desc = "NG+ 3 at 0.25 = enemies have 1.75 x health", group = "Scaling" },
  { key = "dmg_per", type = "number", default = 0.10, min = 0, max = 0.5, step = 0.05, label = "Enemy damage + per level", desc = "NG+ 3 at 0.10 = enemies hit 1.3 x as hard", group = "Scaling" },
  { key = "cap", type = "int", default = 10, min = 1, max = 30, step = 1, label = "Highest NG+ level", desc = "The offer stops here", group = "Scaling" },
  { key = "reward_per", type = "number", default = 0.2, min = 0, max = 2, step = 0.05, label = "Reward per level", desc = "Perk points per cleared wave = this x level x 0.5, and x level x 4 for winning (needs the perks mod)", group = "Rewards" },
  { key = "auto_offer", type = "bool", default = true, label = "Offer the next level after a win", desc = "A message after victory; accept with 'ng accept' or in the Forge menu", group = "General" },
  { key = "flash", type = "bool", default = true, label = "Show messages", desc = "Short messages for offers and level changes", group = "General" },
}, { label = "New Game+" })
local function opt(k) return S.get(MOD, k) end
local floor = math.floor
local function say(t) forge.log("NG+: " .. t); if opt("flash") and ForgeMenu and ForgeMenu.flash then ForgeMenu.flash("NG+: " .. t) end end
local function isHost() return not ForgeNet or ForgeNet.isHost() end

NewGamePlus = NewGamePlus or {}

local state = forge.recall("state", nil) or {}
state.level = floor(tonumber(state.level) or 0)
state.clears = floor(tonumber(state.clears) or 0)
state.best = floor(tonumber(state.best) or 0)
state.paid = tonumber(state.paid) or 0
local dirty = false
local function touch() dirty = true end
forge.every(1, function() if dirty then dirty = false; forge.store("state", state) end end)

local pending            -- the level on offer after a win (nil: none)
local applied = false    -- this machine applied factors (so it may be paid)
function NewGamePlus.level() return state.level end
function NewGamePlus.state() return state end
function NewGamePlus.offer() return pending end
function NewGamePlus.applied() return applied end
function NewGamePlus.factors(level)
  level = math.max(0, floor(tonumber(level) or state.level))
  return { hp = 1 + opt("hp_per") * level, dmg = 1 + opt("dmg_per") * level, reward = opt("reward_per") * level }
end

local function clearFactors()
  if ForgeMult then pcall(ForgeMult.clear, "ngplus") end
  applied = false
end
local function apply()
  if not (opt("enabled") and state.level > 0 and isHost() and ForgeMult) then clearFactors(); return end
  local f = NewGamePlus.factors()
  local ok, err = pcall(function()
    ForgeMult.set("ngplus", "GlobalEnemyHealthMultiplier", f.hp)
    ForgeMult.set("ngplus", "GlobalEnemyDamageMultiplier", f.dmg)
  end)
  if ok then applied = true else forge.log("ng+: could not apply the factors: " .. tostring(err)) end
end
NewGamePlus.apply = apply

local function setLevel(n)
  n = math.max(0, math.min(opt("cap"), floor(tonumber(n) or 0)))
  state.level = n; pending = nil; touch(); apply()
  say(n == 0 and "off (level 0)" or string.format("level %d: enemies x%.2f health, x%.2f damage", n, NewGamePlus.factors().hp, NewGamePlus.factors().dmg))
  return n
end
NewGamePlus.set = setLevel

-- ------------------------------------------------------------------ run events
local function onProgress(ev, fn) if Progress then Progress.on(ev, fn, MOD) else ProgressLater = ProgressLater or {}; table.insert(ProgressLater, { ev, fn, MOD }) end end
local function award(n, why)
  if n <= 0 or not applied or not (Perks and Perks.award) then return end
  local ok, whole = pcall(Perks.award, n, why, true)
  if ok then state.paid = state.paid + n; touch() end
end
local function offerNext(run)
  if not (opt("enabled") and opt("auto_offer")) then return end
  local nxt = math.min(opt("cap"), state.level + 1)
  if nxt <= state.level then say("you are at the highest level (" .. state.level .. ")"); return end
  if pending == nxt then return end     -- (the last wave and the victory both ask: say it once)
  pending = nxt
  say(string.format("New Game+ %d is on offer (enemies x%.2f health, x%.2f damage, better rewards): type 'ng accept'", nxt, 1 + opt("hp_per") * nxt, 1 + opt("dmg_per") * nxt))
end
onProgress("level", function() pending = nil; apply() end)
onProgress("runstart", apply)
onProgress("wavestart", apply)       -- the game or another mod may have reset Main: factors are composed again, idempotent
onProgress("wave", function(run)
  if not opt("enabled") then return end
  award(opt("reward_per") * state.level * 0.5, "NG+ wave")
  if run and run.final and run.final > 0 and run.wave >= run.final then offerNext(run) end
end)
onProgress("victory", function(run)
  if not opt("enabled") then return end
  if state.level > 0 and applied then
    state.clears = state.clears + 1; state.best = math.max(state.best, state.level); touch()
    award(opt("reward_per") * state.level * 4, "NG+ victory")
    if Ach and Ach.max then pcall(Ach.max, "ng_level", state.level) end
    say(string.format("NG+ %d cleared (%d in all)", state.level, state.clears))
  end
  offerNext(run)
end)
forge.settings.onchange(MOD, function(key)
  if key == "enabled" or key == "hp_per" or key == "dmg_per" or key == "cap" then
    if key == "cap" and state.level > opt("cap") then state.level = opt("cap"); touch() end
    apply()
  end
end)

-- ------------------------------------------------------------------ console and menu
local function status()
  forge.log(string.format("ng+: level %d%s, %d cleared, best %d%s%s", state.level, opt("enabled") and "" or " (switched off)", state.clears, state.best,
    pending and (", offer: level " .. pending) or "", applied and ", factors active" or ""))
  if state.level > 0 then local f = NewGamePlus.factors(); forge.log(string.format("  enemies x%.2f health, x%.2f damage; about %.1f perk points per cleared wave", f.hp, f.dmg, f.reward * 0.5)) end
end
forge.command("ng", function(args)
  local a, rest = tostring(args or ""):match("^%s*(%S*)%s*(.-)%s*$"); a = a:lower()
  if a == "" or a == "status" then return status() end
  if a == "rules" then
    forge.log(string.format("NG+ rules: each level adds %.0f%% enemy health and %.0f%% enemy damage; rewards grow by %.2f x level; highest level %d", opt("hp_per") * 100, opt("dmg_per") * 100, opt("reward_per"), opt("cap")))
    return
  end
  if a ~= "help" and ForgeNet and not ForgeNet.hostOnly("New Game+") then return end
  if a == "accept" then
    if not pending then return forge.log("ng+: no offer right now (win a level first, or use 'ng set <n>')") end
    setLevel(pending)
  elseif a == "up" then setLevel(state.level + 1)
  elseif a == "down" then setLevel(state.level - 1)
  elseif a == "set" then
    if not tonumber(rest) then return forge.log("usage: ng set <level 0-" .. opt("cap") .. ">") end
    setLevel(tonumber(rest))
  elseif a == "off" then setLevel(0)
  elseif a == "decline" then pending = nil; forge.log("ng+: offer declined")
  else forge.log("usage: ng [status|rules|accept|decline|up|down|set <n>|off]") end
end)

local function onForgeMenu(fn) if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end end
onForgeMenu(function()
  ForgeMenu.page("New Game+", function() return {
    { label = function() return "New Game+: " .. (opt("enabled") and "ON" or "off") end, enter = function() S.set(MOD, "enabled", not opt("enabled")) end,
      hint = function() return state.clears .. " cleared, best level " .. state.best end },
    { label = function() return "Level: " .. state.level end, left = function() if isHost() then setLevel(state.level - 1) end end, right = function() if isHost() then setLevel(state.level + 1) end end,
      hint = function() local f = NewGamePlus.factors(); return string.format("Enemies x%.2f health, x%.2f damage (host only)", f.hp, f.dmg) end },
    { label = function() return pending and ("Accept offer: level " .. pending) or "No offer (win a level)" end, enter = function() if pending and isHost() then setLevel(pending) end end },
    { label = function() return "Back to level 0" end, enter = function() if isHost() then setLevel(0) end end },
  } end, { group = "Gameplay", info = "Harder, better paying replays" })
end)
