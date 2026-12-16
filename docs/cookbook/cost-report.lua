-- Title: Mod cost report with PerfProbe
-- Level: intermediate
-- What it does: "cost" prints what all mods cost per frame and the cost of one named mod; "cost sample" closes the measuring window first. PerfProbe keeps a history you can print or send to the tool.
-- Uses: forge.command, forge.log, PerfProbe.sample, PerfProbe.last, PerfProbe.history, PerfProbe.totalMs, PerfProbe.cost, PerfProbe.file
forge.command("cost", function(args)
  if not PerfProbe then forge.log("perfprobe.lua is not installed") return end
  local word = (args or ""):match("%S+")
  if word == "sample" then PerfProbe.sample() end
  local last = PerfProbe.last()
  if not last then forge.log("no sample yet") return end
  forge.log(string.format("all mods %.2f ms per frame of %.1f ms (%d samples kept)", PerfProbe.totalMs(), last.frameMs, #PerfProbe.history()))
  local row = word and word ~= "sample" and PerfProbe.cost(word)
  if row then forge.log(string.format("%s: %.2f ms (worst %.1f), %d hooks", row.name, row.avgMs, row.maxMs, row.hooks)) end
  local file = PerfProbe.file()
  forge.log("bridge file: " .. (file.ok and "written" or ("not written: " .. tostring(file.why))))
end)
