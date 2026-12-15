-- Title: A command that only the host may use
-- Level: intermediate
-- What it does: "skipbuild" skips the build phase when you are the host and tells a client why it does nothing.
-- Uses: forge.command, forge.all, forge.call, ForgeNet.hostOnly, ForgeNet.localPC (from forgenet.lua)
forge.command("skipbuild", function()
  if ForgeNet and not ForgeNet.hostOnly("skipbuild") then return end
  local pc = ForgeNet and ForgeNet.localPC() or forge.all("DunDefPlayerController")[1]
  if not pc then forge.log("skipbuild: not in a level") return end
  forge.call(pc, "ServerWantToSkipBuildPhase", true)
  forge.log("build phase skipped")
end)
