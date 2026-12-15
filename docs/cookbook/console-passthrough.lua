-- Title: Run game console commands from a mod
-- Level: intermediate
-- What it does: "run spawn Orc" sends any text to the game console, so one mod can use the commands of another (spawn, map, mission ...).
-- Uses: forge.command, forge.all, forge.call (ConsoleCommand)
forge.command("run", function(args)
  local cmd = args and args:match("^%s*(.-)%s*$")
  if not cmd or cmd == "" then forge.log("use: run <console command>") return end
  local console = forge.all("Console")[1]
  if not console then forge.log("run: the console is not ready") return end
  forge.call(console, "ConsoleCommand", cmd)
end)
