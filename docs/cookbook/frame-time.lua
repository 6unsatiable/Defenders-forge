-- Title: Average frame time
-- Level: intermediate
-- What it does: every 10 seconds logs the average frame time and frames per second measured with forge.tick.
-- Uses: forge.tick, forge.every, forge.log
local frames, total = 0, 0

forge.tick(function(dt)
  frames = frames + 1
  total = total + dt
end)

forge.every(10, function()
  if frames > 0 and total > 0 then
    forge.log(string.format("average frame %.1f ms (%.0f fps)", total / frames * 1000, frames / total))
  end
  frames, total = 0, 0
end)
