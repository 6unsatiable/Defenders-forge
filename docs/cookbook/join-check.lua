-- Title: Check an address before you join
-- Level: intermediate
-- What it does: "addr 203.0.113.5:7777" tells whether the text is a valid game address and what port it would use. "mpstatus" prints the join helper's status, "mpjson" the status as JSON, and "mpjoin <address>" joins (the helper refuses while you host other players).
-- Uses: forge.command, forge.log, ForgeJoin.parse, ForgeJoin.validate, ForgeJoin.status, ForgeJoin.report, ForgeJoin.json, ForgeJoin.parseJson, ForgeJoin.join
forge.command("addr", function(args)
  if not ForgeJoin then forge.log("forgejoin.lua is not installed") return end
  local host, port = ForgeJoin.parse(args)   -- host, port or nil and the reason
  if not host then forge.log("not an address: " .. tostring(port)) return end
  local h2, p2 = ForgeJoin.validate(host, port)
  forge.log(string.format("host %s port %s (validated: %s %s)", host, tostring(port), tostring(h2), tostring(p2)))
end)

forge.command("mpstatus", function()
  if not ForgeJoin then forge.log("forgejoin.lua is not installed") return end
  local s = ForgeJoin.status()
  forge.log("mode " .. tostring(s.mode) .. ", map " .. tostring(s.map) .. ", net driver " .. tostring(s.netDriver))
  ForgeJoin.report()   -- the same, as several log lines
end)

forge.command("mpjson", function()
  if not ForgeJoin then return end
  local text = ForgeJoin.json(ForgeJoin.status())
  local back = ForgeJoin.parseJson(text)   -- the sandbox has no JSON of its own; this is a small one
  forge.log(#text .. " characters, mode after a round trip: " .. tostring(back and back.mode))
end)

forge.command("mpjoin", function(args)
  if not ForgeJoin then return end
  local host, port = ForgeJoin.parse(args)
  if not host then forge.log("not an address: " .. tostring(port)) return end
  forge.log(ForgeJoin.join(host, port))   -- text; "ERROR: ..." is a refusal
end)
