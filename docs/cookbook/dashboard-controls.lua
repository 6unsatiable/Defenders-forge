-- Title: Use the dashboard's whitelisted controls
-- Level: advanced
-- What it does: "dash" lists the controls the tool's Dashboard page may call, "dash arm" publishes the live numbers for 15 seconds and "dash heal" runs one control. Only names on the list exist and every value is checked again by the mod.
-- Uses: forge.command, forge.log, Dashboard.names, Dashboard.arm, Dashboard.armed, Dashboard.command
forge.command("dash", function(args)
  if not Dashboard then forge.log("dashboard.lua is not installed") return end
  local verb, value = (args or ""):match("^(%S*)%s*(%S*)")
  if verb == "arm" then forge.log(Dashboard.arm(15))
  elseif verb ~= "" then forge.log(Dashboard.command(verb, value ~= "" and value or nil))   -- "ERROR: ..." for an unknown name or a bad value
  else forge.log("controls: " .. table.concat(Dashboard.names(), ", ") .. "; armed: " .. tostring(Dashboard.armed())) end
end)
