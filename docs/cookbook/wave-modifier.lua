-- Title: Stronger enemies as the waves go on
-- Level: intermediate
-- What it does: from the "Start wave" on, enemy health grows by "Per wave" percent each wave. Uses ForgeMult when it is installed so other mods can scale health too, and writes the Main value itself when it is not.
-- Uses: forge.after, forge.all, forge.settings.declare, forge.settings.get, call:self, obj:get, obj:set, ForgeMult.set, ForgeMult.clear
local MOD = "wavemodifier"
forge.settings.declare(MOD, {
  start    = { type = "int", default = 3, min = 1, max = 50, label = "Start wave" },
  per_wave = { type = "number", default = 10, min = 0, max = 100, step = 5, label = "Per wave (%)" },
}, { label = "Wave modifier" })

local PROP = "GlobalEnemyHealthMultiplier"
local base   -- the value Main had before we touched it (only used without ForgeMult)

local function factorFor(wave)
  local over = wave - forge.settings.get(MOD, "start")
  if over < 0 then return 1 end
  return 1 + over * forge.settings.get(MOD, "per_wave") / 100
end

forge.after("DunDefGameReplicationInfo.BeganCombatPhase", function(call)
  local factor = factorFor(tonumber(call:self():get("WaveNumber")) or 1)
  if ForgeMult then
    ForgeMult.set(MOD, PROP, factor)   -- shared place: the written value is original x every mod's factor
  else
    local main = forge.all("Main")[1]
    if not main then return end
    base = base or main:get(PROP)
    main:set(PROP, base * factor)
  end
  forge.log(string.format("wave modifier: enemy health x%.2f", factor))
end)

-- a new level has a fresh Main with the game's own values
forge.after("DunDefGameReplicationInfo.PostBeginPlay", function()
  base = nil
  if ForgeMult then ForgeMult.clear(MOD) end
end)
