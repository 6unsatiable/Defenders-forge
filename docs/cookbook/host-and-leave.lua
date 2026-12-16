-- Title: Host, leave and bridge files
-- Level: advanced
-- What it does: "hostmap [Map]" starts hosting without the menu, "leave" goes back to the main menu (and keeps asking until it is there), "mpwrite" writes bridge\mp.json for the tool and "modset" prints the mod set the tool wrote. Needs the join helper; the bridge files need Bridge=1.
-- Uses: forge.command, forge.log, ForgeJoin.host, ForgeJoin.leave, ForgeJoin.leaving, ForgeJoin.writeNow, ForgeJoin.modset, ForgeJoin.snapshot
forge.command("hostmap", function(args)
  if not ForgeJoin then return end
  forge.log(ForgeJoin.host((args or ""):match("%S+")))   -- default map LobbyLevel_Normal; text, "ERROR: ..." is a refusal
end)

forge.command("leave", function(args)
  if not ForgeJoin then return end
  forge.log(ForgeJoin.leave(args == "force") .. (ForgeJoin.leaving() and " [leaving]" or ""))
end)

forge.command("mpwrite", function()
  if not ForgeJoin then return end
  local ok, why = ForgeJoin.writeNow()
  forge.log(ok and "bridge\\mp.json written" or ("not written: " .. tostring(why)))
  forge.log("snapshot mode: " .. tostring(ForgeJoin.snapshot().mode))
end)

forge.command("modset", function()
  if not ForgeJoin then return end
  local set, why = ForgeJoin.modset(true)   -- true: read again now
  forge.log(set and (#set.mods .. " mods in the set, hash " .. tostring(set.hash)) or ("no mod set: " .. tostring(why)))
end)
