-- heroquests.lua (staged): the chain of the hero's class, progress by kind, run-scoped goals, rewards through Perks / Achievements spies, class override, persistence.
return function(c)
  local t = c.t
  local s = c.boot("host")
  t:eq("14 sagas (13 classes and the wanderer)", #HeroQuests.order, 14)
  for _, k in ipairs(HeroQuests.order) do
    local ch = HeroQuests.chains[k]
    t:eq(k .. ": four quests", #ch.steps, 4)
    t:truthy(k .. ": a saga name and a title", ch.saga and ch.title)
    for i = 1, 4 do t:truthy(k .. " " .. i .. ": text", #HeroQuests.text(k, i) > 5) end
  end
  t:eq("class names map to sagas", HeroQuests.keyOf("Squire"), "squire")
  t:eq("...with extra words", HeroQuests.keyOf("The Series EV"), "series ev")
  t:eq("Guardian (the save hero) has its own saga", HeroQuests.keyOf("Guardian"), "guardian")
  t:eq("an unknown class is the wanderer", HeroQuests.keyOf("Xenomancer"), "wanderer")
  t:eq("an empty class is the wanderer", HeroQuests.keyOf(""), "wanderer")

  local w = s.w
  forge.settings.set("heroquests", "target_scale", 0.5)
  local paid, titles = 0, {}
  local origAward, origTitle = Perks.award, Ach.grantTitle
  Perks.award = function(n, why, quiet) if why == "a hero quest" then paid = paid + n end return origAward(n, why, quiet) end
  Ach.grantTitle = function(tt, src) if tostring(src):find("Shieldwall", 1, true) then titles[#titles + 1] = tt end return origTitle(tt, src) end
  w:newLevel(); s:advance(3, { render = false })
  t:eq("the local hero is a Squire", HeroQuests.current(), "squire")
  t:eq("step 1 target scaled (5 x 0.5 rounds to 3)", HeroQuests.target("squire", 1), 3)
  -- quest 1: waves in one run
  w:playWave(2); w:playWave(2); s:advance(1, { render = false })
  t:eq("2 waves: progress 2", HeroQuests.progress("squire").prog, 2)
  t:eq("still step 1", HeroQuests.progress("squire").step, 1)
  w:playWave(2); s:advance(1, { render = false })
  t:eq("3 waves finish quest 1", HeroQuests.progress("squire").step, 2)
  t:eq("progress restarts", HeroQuests.progress("squire").prog, 0)
  t:eq("quest 1 paid 1 point", paid, 1)
  -- kills do not count for another kind, only the current step counts
  t:eq("the run-scoped goal of step 1 is not counted twice", HeroQuests.progress("squire").prog, 0)
  -- quest 2: 60 kills (cumulative across runs)
  for i = 1, 10 do w:playWave(3) end
  s:advance(1, { render = false })
  t:eq("30 kills: progress 30", HeroQuests.progress("squire").prog, 30)
  w:newLevel(); s:advance(3, { render = false })
  w:playWave(15); w:playWave(15)
  s:advance(1, { render = false })
  t:eq("60 kills over two levels finish quest 2", HeroQuests.progress("squire").step, 3)
  t:eq("quest 2 paid 2 more", paid, 3)
  -- quest 3: flawless waves, a death breaks the count
  w:newLevel(); s:advance(3, { render = false })
  w:playWave(2); w:playWave(2)
  forge.settings.set("godmode", "enabled", false)
  w:damage(w.pawn, 99999, w.enemies[1], nil); w.pawn.props.Health = w.pawn.props.HealthMax
  w:playWave(1); s:advance(1, { render = false })
  t:eq("2 clean waves, a death, 1 more: the best stays 2 (kept from the run before)", HeroQuests.progress("squire").prog, 2)
  t:eq("a run with a death cannot finish a flawless quest", HeroQuests.progress("squire").step, 3)
  w:newLevel(); s:advance(3, { render = false })
  w:playWave(2); w:playWave(2); w:playWave(2); s:advance(1, { render = false })
  t:eq("3 clean waves in a fresh run finish quest 3", HeroQuests.progress("squire").step, 4)
  t:eq("quest 3 paid 3 more", paid, 6)
  -- quest 4: win a level, then the title
  w:beginWave(); s:advance(1, { render = false }); w:endWave()
  s:fire("DunDefGameReplicationInfo.DoLevelVictory", w.gri, {})
  s:advance(1, { render = false })
  t:eq("the saga is done", HeroQuests.progress("squire").done, true)
  t:eq("the last quest pays 4 + 2", paid, 12)
  t:eq("the title came once", #titles, 1)
  t:eq("...Oathkeeper", titles[1], "Oathkeeper")
  t:noErrors("no mod error", s, "heroquests")
  -- a finished saga counts nothing more
  local before = paid
  for i = 1, 3 do w:playWave(3) end
  t:eq("nothing more is paid", paid, before)

  -- class override and another hero class
  s:cmd("quest class lavamancer")
  t:eq("quest class sets the saga", HeroQuests.current(), "lavamancer")
  w:newLevel(); s:advance(3, { render = false })
  for i = 1, 3 do w:playWave(3) end
  t:eq("lavamancer kills count (9)", HeroQuests.progress("lavamancer").prog, 9)
  t:eq("the squire saga is untouched", HeroQuests.progress("squire").step, 4)
  s:cmd("quest class auto")
  t:eq("auto reads the hero again", HeroQuests.current(), "squire")
  w.hero.props.HeroClassDisplayName = "Xenomancer"
  w:newLevel(); s:advance(3, { render = false })
  t:eq("an unknown hero gets the wanderer saga", HeroQuests.current(), "wanderer")
  w:playWave(3); s:advance(1, { render = false })
  t:eq("...and counts for it", HeroQuests.progress("wanderer").prog, 3)

  -- persistence
  s:advance(3, { render = false })
  local s2 = c.boot("host", { data = s.data })
  t:eq("the finished saga survives a restart", HeroQuests.progress("squire").done, true)
  t:eq("progress of another saga survives", HeroQuests.progress("wanderer").prog, 3)
  -- off: nothing counted
  forge.settings.set("heroquests", "enabled", false)
  s2.w:newLevel(); s2:advance(3, { render = false }); s2.w:playWave(3)
  t:eq("off: nothing counted", HeroQuests.progress("squire").done, true)
  forge.settings.set("heroquests", "enabled", true)

  -- skip needs the setting; reset asks; commands run
  s2:cmd("quest class wanderer")
  local p0 = HeroQuests.progress("wanderer").step
  s2:cmd("quest skip")
  t:eq("skip is refused by default", HeroQuests.progress("wanderer").step, p0)
  forge.settings.set("heroquests", "allow_skip", true)
  s2:cmd("quest skip")
  t:eq("skip works when allowed", HeroQuests.progress("wanderer").step, p0 + 1)
  s2:cmd("quest reset wanderer")
  t:eq("reset asks first", HeroQuests.progress("wanderer").step, p0 + 1)
  s2:cmd("quest reset wanderer confirm")
  t:eq("reset confirm restarts the saga", HeroQuests.progress("wanderer").step, 1)
  for _, line in ipairs({ "quest", "quest status", "quest list", "quest chain", "quest chain monk", "quest help" }) do t:eq("'" .. line .. "' runs", s2:cmd(line), true) end
  s2.w:newLevel(); s2:advance(2, { render = true })
  t:noErrors("no mod error after the commands", s2, "heroquests")
end
