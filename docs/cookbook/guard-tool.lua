-- Title: Crash guard helper
-- Level: advanced
-- What it does: "guard" shows what the crash guard switched off. "guard restore <mod|all>" lets a mod load again at the next reload, "guard off <mod>" switches a mod off through the guard list.
-- Uses: forge.guard.status, forge.guard.restore, forge.guard.disable, forge.command, forge.log
forge.command("guard", function(args)
  local verb, name = (args or ""):match("^(%S*)%s*(%S*)")
  if verb == "restore" and name ~= "" then
    forge.log("released " .. forge.guard.restore(name) .. " mod(s); they load at the next reload or start")
  elseif verb == "off" and name ~= "" then
    local ok, err = pcall(forge.guard.disable, name)   -- a bad name raises an error; the guard itself cannot be switched off
    forge.log(ok and (err and ("switched off: " .. name) or "already off") or ("refused: " .. tostring(err)))
  else
    local st = forge.guard.status()
    forge.log("crash guard " .. (st.enabled and "on" or "off") .. ", " .. #st.disabled .. " mod(s) switched off, " .. #st.history .. " event(s)")
    for _, d in ipairs(st.disabled) do forge.log("  " .. d.mod .. ": " .. d.reason) end
  end
end)
