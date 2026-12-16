-- Title: Test the crash report
-- Level: advanced
-- What it does: "crashtest" crashes the game on purpose so you can look at the crash report. It only works with CrashTest=1 under [Forge] in forge.ini; without it the call raises an error that is logged. Never ship this in a mod for others.
-- Uses: forge.crashtest, forge.command, forge.log
forge.command("crashtest", function()
  local ok, err = pcall(forge.crashtest)
  if not ok then forge.log("crashtest refused: " .. tostring(err)) end
end)
