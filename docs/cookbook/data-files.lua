-- Title: Read and write a data file safely
-- Level: advanced
-- What it does: "datatest" writes a small table to ForgeMods\bosses as a data file (never run as code), reads it back with ForgeDefs.read and deletes it. ForgeDefs.parse and ForgeDefs.serialize turn text into a table and back without ever running it.
-- Uses: forge.command, forge.log, ForgeDefs.parse, ForgeDefs.serialize, ForgeDefs.write, ForgeDefs.read, ForgeDefs.list, ForgeDefs.remove
forge.command("datatest", function()
  if not ForgeDefs then forge.log("commondefs.lua is not installed") return end
  local text = ForgeDefs.serialize({ name = "Cookbook", health = 2.5, tags = { "a", "b" } })   -- "return { ... }"
  local back, why = ForgeDefs.parse(text)                                                       -- nil and "line N: why" for anything that is not plain data
  forge.log("round trip " .. (back and back.name or tostring(why)))
  local bad, err = ForgeDefs.parse("return { a = f() }")
  forge.log("a call is refused: " .. tostring(bad == nil) .. " (" .. tostring(err) .. ")")
  local ok, reason = ForgeDefs.write("bosses", "cookbooktest", { name = "Cookbook", health = 2.5 })
  forge.log("written: " .. tostring(ok) .. (ok and "" or (" " .. tostring(reason))))
  forge.log("read back: " .. tostring(ForgeDefs.read("bosses", "cookbooktest") ~= nil) .. ", files: " .. #ForgeDefs.list("bosses"))
  forge.log("removed: " .. tostring(ForgeDefs.remove("bosses", "cookbooktest")))
end)
