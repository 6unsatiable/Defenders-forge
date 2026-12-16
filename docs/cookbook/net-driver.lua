-- Title: Choose the network driver
-- Level: advanced
-- What it does: "netdriver" shows which driver the game uses to host and join, "netdriver ip" selects the UDP driver (port 7777, works without Steam), "netdriver steam" restores the default.
-- Uses: forge.netdriver, forge.command, forge.log
forge.command("netdriver", function(args)
  local want = (args or ""):match("%S+")
  local ok, now
  if want then ok, now = pcall(forge.netdriver, want) else ok, now = pcall(forge.netdriver) end   -- anything but ip and steam raises an error
  if not ok then forge.log("netdriver: " .. tostring(now)) return end
  forge.log("net driver: " .. tostring(now or "not found (unknown game build)"))
end)
