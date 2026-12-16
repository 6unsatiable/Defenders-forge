-- luasim activity driver: plays waves in the fake world so that hooks, timers and HUD code of the mods run the way they do in a game.
-- A 30 second cycle: wave starts and enemies spawn, the hero and a friend are hit, enemies are hit and killed, an item drops, the wave ends,
-- a tower is built, the menu key is pressed now and then. Deterministic (no randomness besides what the mods themselves use).
local Driver = {}

local KINDS = { "Goblin", "Orc", "Kobold", "Ogre", "DarkElf" }

-- one cycle step at cycle second `sec` (0..29). cycle = 1.. (counts up)
local function step(s, sec, cycle)
  local w = s.w
  if sec == 0 then
    w:beginWave()
    w.cycleEnemies = {}
    for i = 1, 4 do w.cycleEnemies[i] = w:spawnEnemy(KINDS[(i + cycle) % #KINDS + 1]) end
  elseif sec == 3 then
    w:damage(w.pawn or (w.friend and w.friend.pawn), 80, w.cycleEnemies and w.cycleEnemies[1], w.cycleEnemies and w.cycleEnemies[1])
    if w.friend then w:damage(w.friend.pawn, 60, nil, w.cycleEnemies[2]) end
  elseif sec == 5 then
    for _, e in ipairs(w.cycleEnemies or {}) do
      if not rawget(e, "_dead") then w:damage(e, 120, w.pc or w.friend.pc, w.pawn or w.friend.pawn) end
    end
  elseif sec == 8 then
    for _, e in ipairs(w.cycleEnemies or {}) do if not rawget(e, "_dead") then w:killEnemy(e, w.pc or w.friend.pc) end end
    w:dropItem({ UserEquipmentName = "Test Blade " .. cycle, EquipmentName = "Sword", Level = 10 + cycle, MaxEquipmentLevel = 60, bIsLocked = false, WeaponDamageBonus = 100 + cycle })
  elseif sec == 10 then
    w:endWave()
    w.gri.props.WaveNumber = w.gri.props.WaveNumber + 1
  elseif sec == 15 then
    w:newTower()
  elseif sec == 18 and cycle == 2 and w.pc then
    w:pressKey("Insert"); w:pressKey("NumPadTwo"); w:pressKey("NumPadFive"); w:pressKey("NumPadZero")
  elseif sec == 20 and cycle == 3 and w.pawn then
    w:damage(w.pawn, 99999, w.cycleEnemies and w.cycleEnemies[1], nil)   -- the hero dies
    w.pawn.props.Health = w.pawn.props.HealthMax
  end
end

-- play `seconds` virtual seconds (default frame 1/30 s). opts: dt, render=false
function Driver.run(s, seconds, opts)
  opts = opts or {}
  local dt = opts.dt or (1 / 30)
  local per = math.max(1, math.floor(1 / dt + 0.5))
  if not s.driverStarted then s.driverStarted = true; s.w:newLevel(); s.driverSec = 0 end
  for _ = 1, seconds do
    local sec = s.driverSec % 30
    step(s, sec, s.driverSec // 30 + 1)
    for _ = 1, per do s:frame(dt, opts.render) end
    s.driverSec = s.driverSec + 1
  end
end

-- the level ends (victory), like the end of a run
function Driver.finish(s)
  local w = s.w
  s:fire("DunDefGameReplicationInfo.DoLevelVictory", w.gri, { })
  s:fire("Main.ShowGameOver", w.main, {})
  s:advance(2, { render = false })
end

return Driver
