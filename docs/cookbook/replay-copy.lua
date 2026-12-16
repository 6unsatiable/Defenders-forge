-- Title: Copy and delete recorded replays
-- Level: advanced
-- What it does: "replays" lists the recorded replays, "replaycopy <name>" keeps a copy named <name>-copy and "replaydelete <name>-copy" removes such a copy. forge.fs is the only file access a mod has.
-- Uses: forge.fs.list, forge.fs.read, forge.fs.write, forge.fs.remove, forge.command, forge.log
forge.command("replays", function()
  for _, f in ipairs(forge.fs.list("replays")) do   -- newest first
    forge.log(string.format("%s  %d bytes", f.name, f.size))
  end
end)

forge.command("replaycopy", function(args)
  local name = (args or ""):match("%S+")
  if not (name and name:match("^[%w_%-]+$") and #name <= 58) then forge.log("replaycopy <name> (letters, digits, - and _ only)") return end   -- a bad name raises an error
  local text = forge.fs.read("replays", name)   -- nil when there is no such replay
  if not text then forge.log("no replay called " .. name) return end
  local ok, why = forge.fs.write("replays", name .. "-copy", text)   -- true, or nil and the reason
  forge.log(ok and ("copied to " .. name .. "-copy") or ("could not copy: " .. tostring(why)))
end)

forge.command("replaydelete", function(args)
  local name = (args or ""):match("%S+")
  if not name or not name:find("-copy", 1, true) then forge.log("replaydelete <name>-copy (only copies made here)") return end
  forge.log(forge.fs.remove("replays", name) and "deleted" or "nothing deleted")
end)
