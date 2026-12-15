-- Title: Hello, console command
-- Level: beginner
-- What it does: adds a console command (F1). Type "hello Bob" and read the line in forge.log.
-- Uses: forge.command, forge.log
forge.command("hello", function(args)
  local name = (args or ""):match("%S+") or "world"
  forge.log("Hello, " .. name .. "!")
end)
