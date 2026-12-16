-- Title: Countdown with timers
-- Level: beginner
-- What it does: "countdown 5" logs 5, 4, 3, 2, 1 once a second and then "go" after the time is up. Shows forge.timer, forge.every, forge.cancel and forge.time.
-- Uses: forge.command, forge.every, forge.timer, forge.cancel, forge.time, forge.log
local running   -- id of the repeating timer, so a second countdown replaces the first

forge.command("countdown", function(args)
  local seconds = math.max(1, math.min(tonumber(args) or 5, 60))
  if running then forge.cancel(running) end
  local started, left = forge.time(), seconds
  running = forge.every(1, function()
    forge.log(tostring(left))
    left = left - 1
    if left <= 0 then forge.cancel(running); running = nil end
  end)
  forge.timer(seconds + 0.5, function()   -- one-shot, after the last tick
    forge.log(string.format("go (%.1f s later)", forge.time() - started))
  end)
end)
