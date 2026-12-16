-- Title: Find property and function names
-- Level: advanced
-- What it does: "describe DunDefPlayer health" logs the lines of forge.describe that contain "health" (properties as "prop Class.Name: Type", functions as "fn Class.Name(...)"). The way to find names before you write a mod.
-- Uses: forge.describe, forge.command, forge.log
forge.command("describe", function(args)
  local class, filter = (args or ""):match("^(%S+)%s*(%S*)")
  if not class then forge.log("describe <Class> [text]") return end
  local ok, lines = pcall(forge.describe, class)   -- an unknown class raises an error
  if not ok then forge.log("describe: " .. tostring(lines)) return end
  local shown = 0
  for _, line in ipairs(lines) do
    if filter == "" or line:lower():find(filter:lower(), 1, true) then
      forge.log(line)
      shown = shown + 1
      if shown >= 40 then forge.log("... (more lines, give a longer filter)") break end
    end
  end
end)
