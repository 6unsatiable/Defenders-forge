-- Title: React to the run's events
-- Level: intermediate
-- What it does: logs a line for the events of a run (start, every wave, victory, game over, run end) through Progress.on, so you do not hook the game yourself. "runinfo" prints the run and the rarity names.
-- Uses: forge.command, forge.log, forge.timer, Progress.on, Progress.run, Progress.isHost, Progress.tierOf, Progress.tierIndex, Progress.endRun, Progress.emit
local OWNER = "runevents"

local function subscribe()
  for _, event in ipairs({ "runstart", "wave", "victory", "gameover", "runend" }) do
    Progress.on(event, function(run) forge.log(string.format("run event %s, wave %s, kills %s", event, tostring(run and run.wave), tostring(run and run.kills))) end, OWNER)
  end
end

-- forgeprogress.lua may load after this file: wait for it
forge.timer(0.2, function() if Progress then subscribe() end end)

forge.command("runinfo", function(args)
  if not Progress then forge.log("forgeprogress.lua is not installed") return end
  local run = Progress.run()   -- nil outside a run
  forge.log(run and ("run on " .. tostring(run.tag) .. ", wave " .. tostring(run.wave) .. "/" .. tostring(run.final)) or "no run in progress")
  forge.log("host: " .. tostring(Progress.isHost()) .. ", grade 9 is " .. tostring(Progress.tierOf(9)) .. " (number " .. tostring(Progress.tierIndex(Progress.tierOf(9))) .. ")")
  if args == "end" then Progress.endRun("cookbook") elseif args == "emit" then Progress.emit("wave", run) end
end)
