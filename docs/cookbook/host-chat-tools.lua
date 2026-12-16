-- Title: Host tools: chat, difficulty and a vote
-- Level: advanced
-- What it does: "hosttool say <text>" sends a line to everybody, "hosttool diff" shows the difficulty, "hosttool diff 3" changes it and "hosttool vote 2" asks the players. Only the host can do these; a client gets the reason. Needs hostpanel.lua.
-- Uses: forge.command, forge.log, HostPanel.chat, HostPanel.difficulty, HostPanel.setDifficulty, HostPanel.vote, HostPanel.voteState, HostPanel.find, HostPanel.kick, ForgeNet.hostOnly
forge.command("hosttool", function(args)
  if not HostPanel then forge.log("hostpanel.lua is not installed") return end
  if ForgeNet and not ForgeNet.hostOnly("hosttool") then return end   -- logs why and returns false on a client
  local verb, rest = (args or ""):match("^(%S*)%s*(.*)$")
  if verb == "say" then forge.log("sent: " .. tostring(HostPanel.chat(rest)))
  elseif verb == "diff" and rest ~= "" then forge.log(tostring(select(2, HostPanel.setDifficulty(tonumber(rest) or -1)) or "difficulty changed"))
  elseif verb == "diff" then forge.log("difficulty " .. tostring(HostPanel.difficulty()))
  elseif verb == "vote" then forge.log(tostring(select(2, HostPanel.vote("diff", tonumber(rest) or -1)) or "vote started") .. ", running: " .. tostring(HostPanel.voteState() ~= nil))
  elseif verb == "kick" then
    local who, why = HostPanel.find(rest)
    if not who then forge.log("kick: " .. tostring(why)) return end
    forge.log(tostring(select(2, HostPanel.kick(rest, "removed by the host")) or "kicked"))
  else forge.log("hosttool say <text> | diff [0-5] | vote <0-5> | kick <player>") end
end)
