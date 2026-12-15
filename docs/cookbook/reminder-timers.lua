-- Title: Break reminders with timers
-- Level: beginner
-- What it does: "remind 30" logs a reminder every 30 minutes; "remind off" stops it; "remind once 5" fires once after 5 minutes.
-- Uses: forge.command, forge.every, forge.timer, forge.cancel, forge.log
local repeating

forge.command("remind", function(args)
  local a, b = (args or ""):match("(%S+)%s*(%S*)")
  if a == "off" then
    if repeating then forge.cancel(repeating) repeating = nil end
    forge.log("reminder off")
  elseif a == "once" and tonumber(b) then
    forge.timer(tonumber(b) * 60, function() forge.log("Reminder: time for a break") end)
    forge.log("reminder in " .. b .. " minutes")
  elseif tonumber(a) then
    if repeating then forge.cancel(repeating) end
    repeating = forge.every(tonumber(a) * 60, function() forge.log("Reminder: time for a break") end)
    forge.log("reminder every " .. a .. " minutes")
  else
    forge.log("use: remind <minutes> | remind once <minutes> | remind off")
  end
end)
