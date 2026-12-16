-- Title: Load a wave script by name
-- Level: advanced
-- What it does: "wavescript" lists the wave scripts in ForgeMods\waves, "wavescript check <name>" reports problems without loading, "wavescript load <name>" loads one and "wavescript stop" unloads it. A script is data (a .json file), never code.
-- Uses: forge.command, forge.log, WaveScripts.list, WaveScripts.check, WaveScripts.load, WaveScripts.stop, WaveScripts.current, WaveScripts.status
forge.command("wavescript", function(args)
  if not WaveScripts then forge.log("waves.lua is not installed") return end
  local verb, name = (args or ""):match("^(%S*)%s*(%S*)")
  if verb == "check" and name ~= "" then
    local script, problems = WaveScripts.check(name)
    forge.log(script and "script is fine" or ("problems: " .. table.concat(problems or {}, "; ")))
  elseif verb == "load" and name ~= "" then
    local ok, problems = WaveScripts.load(name)
    forge.log(ok and ("loaded " .. name) or ("not loaded: " .. table.concat(problems or {}, "; ")))
  elseif verb == "stop" then
    forge.log("stopped " .. tostring(WaveScripts.stop()))
  else
    forge.log("scripts: " .. table.concat(WaveScripts.list(), ", "))
    local st = WaveScripts.status()
    forge.log("loaded: " .. tostring(st.name) .. ", waves " .. tostring(st.waves) .. ", current: " .. tostring(WaveScripts.current()))
  end
end)
