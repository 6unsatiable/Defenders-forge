-- Title: Which mods loaded, and what went wrong
-- Level: intermediate
-- What it does: "modstate" lists every mod file with its state (loaded, failed, off, guard) and load time. "moderrors" prints the errors mod code raised since the last time you asked.
-- Uses: forge.mods, forge.perf.errors, forge.command, forge.log
local seen = 0   -- highest error number printed so far

forge.command("modstate", function()
  for _, m in ipairs(forge.mods()) do
    forge.log(string.format("%-14s %-7s hooks %d ticks %d commands %d  %.1f ms%s", m.name, m.state, m.hooks, m.ticks, m.commands, m.loadMs,
      m.error and ("  ERROR " .. m.error) or ""))
  end
end)

forge.command("moderrors", function()
  local list = forge.perf.errors(seen)   -- only errors after the number given
  for _, e in ipairs(list) do
    seen = math.max(seen, e.seq)
    forge.log(string.format("#%d %s at %.0f s: %s", e.seq, e.mod, e.t, e.msg))
  end
  if #list == 0 then forge.log("no new errors") end
end)
