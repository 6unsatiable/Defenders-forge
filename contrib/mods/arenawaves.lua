-- Arena mode: an endless arena on any map. Every wave has more and tougher enemies, a time limit (reinforcements arrive when it runs out) and every few waves you pick one of several upgrades. Console: arena on|off|status|pick <n>|preview <wave>|best
-- Needs: forgenet (host only), forgemult (owner "arena"), forgeprogress (wave events); optional perks (upgrade effects through Perks.temp)
-- HOST ONLY: it scales enemies (ForgeMult), keeps the level's final wave ahead of the wave being played (like the endless run modifier) and adds enemies with the game's own
-- spawner call, once it has seen the real spawner at work. All of it is removed again when arena mode is switched off (factors, temporary upgrades, timers). The offers are a
-- pure function of the seed, the setting "seed shift" and the arena wave, so a run can be replayed. Status: tested in the game (docs/feature-matrix.md).
local S = forge.settings
local MOD = "arenawaves"
S.declare(MOD, {
  { key = "enabled", type = "bool", default = false, label = "Arena mode", desc = "Endless waves with escalating enemies, a wave timer and upgrade picks (host only)", group = "General" },
  { key = "hp_step", type = "number", default = 0.08, min = 0.02, max = 0.3, step = 0.02, label = "Enemy health + per arena wave", desc = "Wave 11 at 0.08 = 1.8 x health", group = "Escalation" },
  { key = "dmg_step", type = "number", default = 0.04, min = 0, max = 0.2, step = 0.01, label = "Enemy damage + per arena wave", desc = "Wave 11 at 0.04 = 1.4 x damage", group = "Escalation" },
  { key = "cap", type = "number", default = 8, min = 1, max = 30, step = 1, label = "Largest health / damage factor", desc = "Scaling stops here", group = "Escalation" },
  { key = "extra_base", type = "int", default = 2, min = 0, max = 20, step = 1, label = "Extra enemies in wave 1", desc = "Added to what the map spawns", group = "Escalation" },
  { key = "extra_growth", type = "number", default = 1.0, min = 0, max = 3, step = 0.25, label = "Extra enemies more per wave", desc = "Wave n adds base + growth x n", group = "Escalation" },
  { key = "extra_max", type = "int", default = 24, min = 0, max = 80, step = 2, label = "Most extra enemies in one wave", desc = "A cap so a late wave cannot flood the game", group = "Escalation" },
  { key = "pool", type = "choice", default = "mixed", options = { "light", "mixed", "heavy", "all" }, label = "Extra enemy kinds", desc = "light: goblins and kobolds. mixed adds orcs and dark elves. heavy: orcs, skeletons, ogres. all: everything", group = "Escalation" },
  { key = "wave_seconds", type = "int", default = 90, min = 30, max = 300, step = 10, label = "Wave time limit (seconds)", desc = "After this, reinforcements keep arriving until the wave is cleared", group = "Timer" },
  { key = "overtime_gap", type = "int", default = 8, min = 3, max = 30, step = 1, label = "Reinforcements every (seconds)", desc = "While a wave is overdue", group = "Timer" },
  { key = "overtime_count", type = "int", default = 3, min = 1, max = 10, step = 1, label = "Reinforcements per arrival", desc = "Enemies per overtime arrival", group = "Timer" },
  { key = "pick_every", type = "int", default = 2, min = 1, max = 10, step = 1, label = "Upgrade pick every this many waves", desc = "An offer comes after a cleared wave", group = "Upgrades" },
  { key = "pick_options", type = "int", default = 3, min = 2, max = 5, step = 1, label = "Upgrades to choose from", desc = "How many cards an offer has", group = "Upgrades" },
  { key = "pick_auto", type = "int", default = 0, min = 0, max = 120, step = 5, label = "Pick for me after (seconds, 0 = never)", desc = "A random card is taken if the offer is still open", group = "Upgrades" },
  { key = "seed_shift", type = "int", default = 0, min = 0, max = 1000, step = 1, label = "Seed shift", desc = "Changes the offers; the same shift replays the same run", group = "Upgrades" },
  { key = "flash", type = "bool", default = true, label = "Show messages", desc = "Wave starts, offers and results", group = "General" },
}, { label = "Arena mode" })
local function opt(k) return S.get(MOD, k) end
local floor = math.floor
local function try(f, d) local ok, v = pcall(f); if ok and v ~= nil then return v end return d end
local function say(t) forge.log("ARENA: " .. t); if opt("flash") and ForgeMenu and ForgeMenu.flash then ForgeMenu.flash("Arena: " .. t) end end
local function isHost() return not ForgeNet or ForgeNet.isHost() end
local function first(cls) return ForgeNet and ForgeNet.first and ForgeNet.first(cls) or nil end

ArenaWaves = ArenaWaves or {}
local POOLS = { light = { "Goblin", "Kobold" }, mixed = { "Goblin", "Kobold", "Orc", "DarkElf" }, heavy = { "Orc", "Skeleton", "DarkElfWarrior", "Ogre" },
  all = { "Goblin", "Kobold", "Orc", "DarkElf", "DarkElfWarrior", "Skeleton", "Ogre", "Wyvern" } }
-- upgrade cards: kind = a Perks.temp kind (value is the factor of ONE stack), or an instant effect
local CARDS = {
  { id = "might", name = "Might", text = "+10% damage you deal", kind = "dmg", value = 1.10 },
  { id = "vigor", name = "Vigor", text = "+10% maximum health", kind = "hp", value = 1.10 },
  { id = "swift", name = "Swiftness", text = "+4% move speed", kind = "speed", value = 1.04 },
  { id = "well", name = "Wellspring", text = "+10% maximum mana", kind = "mana", value = 1.10 },
  { id = "siege", name = "Siege Craft", text = "+10% defense damage", kind = "tdmg", value = 1.10 },
  { id = "ward", name = "Bulwark", text = "5% less damage taken", kind = "armor", value = 0.95 },
  { id = "mend", name = "Mending", text = "regenerate 0.2% health per second", kind = "regen", value = 0.2, add = true },
  { id = "heal", name = "Second Wind", text = "heal fully now", instant = "heal" },
  { id = "mana", name = "Mana Surge", text = "refill your mana now", instant = "mana" },
}
ArenaWaves.cards = CARDS

local function lcg(seed)
  local s = floor(seed) % 2147483647
  if s <= 0 then s = s + 2147483646 end
  return function(n) s = (s * 48271) % 2147483647; return (s % n) + 1 end
end
-- pure functions of the arena wave
function ArenaWaves.factors(n)
  n = math.max(1, floor(tonumber(n) or 1))
  local cap = opt("cap")
  return { hp = math.min(cap, 1 + opt("hp_step") * (n - 1)), dmg = math.min(cap, 1 + opt("dmg_step") * (n - 1)) }
end
function ArenaWaves.extras(n)
  n = math.max(1, floor(tonumber(n) or 1))
  return math.min(opt("extra_max"), floor(opt("extra_base") + opt("extra_growth") * n))
end
function ArenaWaves.offerFor(n)   -- the cards offered after arena wave n
  local rnd = lcg(n * 7919 + opt("seed_shift") * 104729 + 17)
  local left, out = {}, {}
  for i = 1, #CARDS do left[i] = CARDS[i] end
  for _ = 1, math.min(opt("pick_options"), #left) do out[#out + 1] = table.remove(left, rnd(#left)) end
  return out
end

-- ------------------------------------------------------------------ state
local best = forge.recall("best", nil) or {}
best.wave = floor(tonumber(best.wave) or 0); best.runs = floor(tonumber(best.runs) or 0)
local dirty = false
forge.every(2, function() if dirty then dirty = false; forge.store("best", best) end end)

local run          -- { wave = arena waves started, cleared, stacks = { cardId = n }, offer = {...} }
local applied = false
local spawner, spawnLoc, spawnRot, selfSpawn
local orig       -- the level's own final wave and infinite flag, kept the first time arena mode changes them and put back when it stops
local timers = {}  -- timer ids of the wave (overtime start, reinforcements, auto pick)
local function newRun() run = { wave = 0, cleared = 0, stacks = {}, offer = nil, offerWave = 0, extra = 0, over = false } end
newRun()
function ArenaWaves.run() return run end
function ArenaWaves.best() return best end
local function cancelTimers() for _, id in ipairs(timers) do pcall(forge.cancel, id) end timers = {} end
local function addTimer(id) timers[#timers + 1] = id; if #timers > 30 then table.remove(timers, 1) end end

-- ------------------------------------------------------------------ upgrades
local function applyStacks()
  if not (Perks and Perks.temp) then return end
  pcall(Perks.clearTemp, "arena")
  local by = {}
  for _, card in ipairs(CARDS) do
    local n = run.stacks[card.id]
    if n and n > 0 and card.kind then
      if card.add then by[card.kind] = (by[card.kind] or 0) + card.value * n else by[card.kind] = (by[card.kind] or 1) * card.value ^ n end
    end
  end
  for kind, v in pairs(by) do pcall(Perks.temp, "arena", kind, v) end
end
local function heroPawn() local pc = ForgeNet and ForgeNet.localPC and ForgeNet.localPC(); return pc, pc and try(function() return pc:get("Pawn") end) end
local function pickCard(card)
  if card.instant == "heal" then
    local _, pawn = heroPawn()
    if pawn then local mx = tonumber(try(function() return pawn:get("HealthMax") end, 0)) or 0; if mx > 0 then pcall(function() pawn:set("Health", mx) end) end end
  elseif card.instant == "mana" then
    local pc = heroPawn()
    if pc then local mx = tonumber(try(function() return pc:get("MaxManaPower") end, 0)) or 0; if mx > 0 then pcall(function() pc:set("ManaPower", mx) end) end end
  else run.stacks[card.id] = (run.stacks[card.id] or 0) + 1; applyStacks() end
  say("upgrade: " .. card.name .. " (" .. card.text .. ")" .. ((card.kind and not (Perks and Perks.temp)) and " - needs the perks mod to take effect" or ""))
end
function ArenaWaves.pick(i)
  if not (run and run.offer) then return false, "no offer is open" end
  local card = run.offer[tonumber(i) or 0]
  if not card then return false, "pick a number from 1 to " .. #run.offer end
  run.offer = nil
  pickCard(card)
  return true
end
local function openOffer()
  run.offer = ArenaWaves.offerFor(run.cleared)
  run.offerWave = run.cleared
  local p = {}
  for i, c in ipairs(run.offer) do p[i] = i .. ") " .. c.name .. ": " .. c.text end
  say("pick an upgrade with 'arena pick <n>':  " .. table.concat(p, "   "))
  if opt("pick_auto") > 0 then
    local mine = run.offer
    addTimer(forge.timer(opt("pick_auto"), function() if run and run.offer == mine then ArenaWaves.pick(math.random(#mine)) end end))
  end
end

-- ------------------------------------------------------------------ the arena
local function stop(why)
  cancelTimers()
  if ForgeMult then pcall(ForgeMult.clear, "arena") end
  if Perks and Perks.clearTemp then pcall(Perks.clearTemp, "arena") end
  applied = false
  if orig then
    local o = orig; orig = nil
    pcall(function() o.g:set("IsInfiniteWaveMode", o.inf) end)
    pcall(function() o.g:set("FinalWaveNumber", o.final) end)
  end
  if run and run.wave > 0 and why then
    if run.cleared > best.wave then best.wave = run.cleared; dirty = true end
    best.runs = best.runs + 1; dirty = true
    say(string.format("%s: %d wave(s) cleared (best %d)", why, run.cleared, best.wave))
  end
  newRun()
end
ArenaWaves.stop = stop
local function bumpFinal(w)   -- keep the level's final wave ahead of the wave being played (the same trick as the endless run modifier)
  local g = first("DunDefGameReplicationInfo"); if not g then return end
  local f = tonumber(try(function() return g:get("FinalWaveNumber") end, 0)) or 0
  if not orig or orig.g ~= g then orig = { g = g, final = f, inf = try(function() return g:get("IsInfiniteWaveMode") end, false) and true or false } end
  if f > 0 and f <= w then
    local m = first("Main")
    local ok = m and pcall(forge.call, m, "SetFinalWaveNumber", w + 1)
    if not (ok and (tonumber(try(function() return g:get("FinalWaveNumber") end, 0)) or 0) > w) then pcall(function() g:set("FinalWaveNumber", w + 1) end) end
  end
  pcall(function() g:set("IsInfiniteWaveMode", true) end)
end

forge.hook("Main.WaveSpawnerCreateEnemy", function(call)
  if selfSpawn then return end
  local sp = call:get("aSpawner"); if sp then spawner = sp end
  local l = call:get("SpawnLocation"); if type(l) == "table" then spawnLoc = l end
  local r = call:get("SpawnRotation"); if type(r) == "table" then spawnRot = r end
end)
forge.after("DunDefGameReplicationInfo.PostBeginPlay", function() spawner, spawnLoc, spawnRot, orig = nil, nil, nil, nil; if run and run.wave > 0 then stop("level changed") end applied = false end)

local seq = 0
local function spawnExtra(n)
  local m = first("Main")
  if not (m and spawner and spawnLoc) then return false end
  local pool = POOLS[opt("pool")] or POOLS.mixed
  local list = {}
  for i = 1, #pool do list[i] = pool[i] end
  if n >= 8 and opt("pool") == "mixed" then list[#list + 1] = "Ogre" end
  local kind = list[(seq % #list) + 1]; seq = seq + 1
  local arch = (ForgeCache and ForgeCache.find or forge.find)("DunDefArchetypes.Enemy" .. kind)
  if not arch then return false end
  local a = seq * 2.399963                       -- golden angle: spread around the spawner without a random call
  local loc = { x = spawnLoc.x + math.cos(a) * 160, y = spawnLoc.y + math.sin(a) * 160, z = spawnLoc.z }
  selfSpawn = true
  local ok, e = pcall(forge.call, m, "WaveSpawnerCreateEnemy", spawner, arch, loc, spawnRot or { pitch = 0, yaw = 0, roll = 0 })
  selfSpawn = false
  return ok and e ~= nil
end
local function spawnBatch(count, n)
  local made = 0
  for _ = 1, math.min(count, 4) do if spawnExtra(n) then made = made + 1 end end
  local rest = count - 4
  if rest > 0 then addTimer(forge.timer(0.5, function() if applied then spawnBatch(rest, n) end end)) end
  return made
end

local function begin(w)
  if not (opt("enabled") and isHost()) then return end
  run.wave = run.wave + 1
  applied = true
  cancelTimers()
  if run.offer then ArenaWaves.pick(math.random(#run.offer)) end      -- an open offer is taken for you when the next wave starts
  bumpFinal(tonumber(w) or 0)
  local f = ArenaWaves.factors(run.wave)
  if ForgeMult then
    pcall(ForgeMult.set, "arena", "GlobalEnemyHealthMultiplier", f.hp)
    pcall(ForgeMult.set, "arena", "GlobalEnemyDamageMultiplier", f.dmg)
  end
  local extra = ArenaWaves.extras(run.wave)
  run.extra = extra; run.over = false
  addTimer(forge.timer(1.5, function() if applied then spawnBatch(extra, run.wave) end end))   -- after the map's own spawns began
  addTimer(forge.timer(opt("wave_seconds"), function()
    if not applied then return end
    run.over = true
    say("wave " .. run.wave .. " is overdue: reinforcements are coming")
    addTimer(forge.every(opt("overtime_gap"), function() if applied and run.over then spawnBatch(opt("overtime_count"), run.wave) end end))
  end))
  say(string.format("arena wave %d: enemies x%.2f health, x%.2f damage, +%d extra, %ds limit", run.wave, f.hp, f.dmg, extra, opt("wave_seconds")))
end
local function onProgress(ev, fn) if Progress then Progress.on(ev, fn, MOD) else ProgressLater = ProgressLater or {}; table.insert(ProgressLater, { ev, fn, MOD }) end end
onProgress("wavestart", function(r, wave) begin(wave) end)
onProgress("wave", function(r, wave)
  if not (opt("enabled") and applied) then return end
  cancelTimers(); run.over = false
  run.cleared = run.cleared + 1
  if run.cleared > best.wave then best.wave = run.cleared; dirty = true end
  if run.cleared % opt("pick_every") == 0 then openOffer() end
end)
onProgress("runend", function(r, reason) if applied then stop(reason == "victory" and "arena ended" or "run over") end end)
onProgress("level", function() if run and run.wave > 0 then stop("level changed") end end)
forge.hook("DunDefGameReplicationInfo.AwardWaveCompletion", function(call)    -- before the game decides whether this was the last wave
  if applied and opt("enabled") and isHost() then bumpFinal(tonumber(call:get("theWaveNumber")) or 0) end
end)
forge.settings.onchange(MOD, function(key, new) if key == "enabled" and not new and (applied or (run and run.wave > 0)) then stop("arena off") end end)

-- ------------------------------------------------------------------ console and menu
forge.command("arena", function(args)
  local a, rest = tostring(args or ""):match("^%s*(%S*)%s*(.-)%s*$"); a = a:lower()
  if a == "on" then
    if ForgeNet and not ForgeNet.hostOnly("Arena mode") then return end
    S.set(MOD, "enabled", true); forge.log("arena mode ON: it starts with the next wave")
  elseif a == "off" then S.set(MOD, "enabled", false); stop("arena off"); forge.log("arena mode off")
  elseif a == "pick" then
    local ok, why = ArenaWaves.pick(rest)
    if not ok then forge.log("arena: " .. why) end
  elseif a == "preview" then
    local n = floor(tonumber(rest) or ((run and run.wave or 0) + 1))
    local f = ArenaWaves.factors(n)
    forge.log(string.format("arena wave %d: enemies x%.2f health, x%.2f damage, +%d extra enemies", n, f.hp, f.dmg, ArenaWaves.extras(n)))
    local p = {}; for i, c in ipairs(ArenaWaves.offerFor(n)) do p[i] = c.name end
    forge.log("  offer after it (if one is due): " .. table.concat(p, ", "))
  elseif a == "best" then forge.log(string.format("arena best: %d waves cleared in %d run(s)", best.wave, best.runs))
  elseif a == "" or a == "status" then
    forge.log(string.format("arena: %s, wave %d, %d cleared, best %d%s", opt("enabled") and "ON" or "off", run.wave, run.cleared, best.wave, run.offer and ", an offer is open (arena pick <n>)" or ""))
    local st = {}; for _, c in ipairs(CARDS) do if run.stacks[c.id] then st[#st + 1] = c.name .. " x" .. run.stacks[c.id] end end
    if #st > 0 then forge.log("  upgrades: " .. table.concat(st, ", ")) end
  else forge.log("usage: arena [status|on|off|pick <n>|preview <wave>|best]") end
end)

local function onForgeMenu(fn) if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end end
onForgeMenu(function()
  ForgeMenu.page("Arena mode", function()
    local rows = {
      { label = function() return "Arena mode: " .. (opt("enabled") and "ON" or "off") end, enter = function() if isHost() then S.set(MOD, "enabled", not opt("enabled")) end end, hint = function() return "Host only. Wave " .. run.wave .. ", best " .. best.wave end },
      { label = function() return string.format("Next wave: x%.2f health, +%d enemies", ArenaWaves.factors(run.wave + 1).hp, ArenaWaves.extras(run.wave + 1)) end },
    }
    if run.offer then
      rows[#rows + 1] = { header = "Pick an upgrade", label = function() return "Pick an upgrade" end }
      for i, card in ipairs(run.offer) do rows[#rows + 1] = { label = function() return card.name .. ": " .. card.text end, enter = function() ArenaWaves.pick(i) end } end
    end
    return rows
  end, { group = "Gameplay", info = "Endless escalating arena" })
end)
