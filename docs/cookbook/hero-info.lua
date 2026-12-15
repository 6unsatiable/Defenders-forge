-- Title: Show hero information
-- Level: beginner
-- What it does: "heroinfo" logs each local hero's name, level, health and mana, wrapped in pcall so a missing value never stops it.
-- Uses: forge.command, forge.all, obj:get, pcall
forge.command("heroinfo", function()
  for _, pc in ipairs(forge.all("DunDefPlayerController")) do
    local ok, text = pcall(function()
      local hero, pawn = pc:get("myHero"), pc:get("Pawn")
      return string.format("%s level %s, health %s/%s, mana %s/%s",
        tostring(hero:get("HeroName")), tostring(hero:get("HeroLevel")),
        tostring(pawn:get("Health")), tostring(pawn:get("HealthMax")),
        tostring(pc:get("ManaPower")), tostring(pc:get("MaxManaPower")))
    end)
    forge.log(ok and text or "heroinfo: no hero yet")
  end
end)
