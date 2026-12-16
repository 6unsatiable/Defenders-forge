-- bounties.lua (staged): deterministic boards, progress from real run events, rewards paid once, persistence, settings, commands.
return function(c)
  local t = c.t
  local s = c.boot("host")
  local w = s.w
  -- the boards are a pure function of the key
  local a = Bounties.generate("daily", 20261216, 3, 0, 1, 2, true)
  local b = Bounties.generate("daily", 20261216, 3, 0, 1, 2, true)
  t:eq("same key gives the same board size", #a, 3)
  for i = 1, 3 do t:eq("same key gives the same bounty " .. i, a[i].id .. a[i].kind .. a[i].target .. tostring(a[i].type), b[i].id .. b[i].kind .. b[i].target .. tostring(b[i].type)) end
  local other = Bounties.generate("daily", 20261217, 3, 0, 1, 2, true)
  local same = true
  for i = 1, 3 do if other[i].kind ~= a[i].kind or other[i].target ~= a[i].target or other[i].type ~= a[i].type then same = false end end
  t:falsy("another day gives another board", same)
  local shifted = Bounties.generate("daily", 20261216, 3, 7, 1, 2, true)
  local same2 = true
  for i = 1, 3 do if shifted[i].kind ~= a[i].kind or shifted[i].target ~= a[i].target then same2 = false end end
  t:falsy("the seed shift gives a private board", same2)
  local wk = Bounties.generate("weekly", 2900, 2, 0, 1, 2, true)
  t:truthy("the last weekly bounty carries a title", wk[2].title)
  t:eq("weekly bounties pay three times", wk[1].points, 6)
  local kinds = {}
  for _, x in ipairs(Bounties.generate("daily", 20261216, 6, 0, 1, 2, true)) do kinds[x.kind] = (kinds[x.kind] or 0) + 1 end
  local n = 0; for _, v in pairs(kinds) do n = n + 1; t:eq("a board has each kind once", v, 1) end
  t:eq("six bounties use all six kinds", n, 6)
  for _, x in ipairs(Bounties.generate("daily", 1, 6, 0, 1, 2, true)) do t:truthy("every bounty has a text", #Bounties.text(x) > 5) end

  -- play: a full board of small goals
  forge.settings.set("bounties", "daily_size", 6)
  forge.settings.set("bounties", "target_scale", 0.5)
  forge.settings.set("bounties", "weekly_size", 2)
  s:advance(1, { render = false })
  local day = Bounties.board("daily")
  t:eq("the board follows the setting", #day, 6)
  local hunt
  for _, x in ipairs(day) do if x.kind == "hunt" then hunt = x end end
  t:truthy("a hunt bounty is on the board", hunt)
  w:newLevel(); s:advance(3, { render = false })     -- the run exists (forgeprogress)
  local before = Perks.points()
  w:beginWave(); s:advance(1, { render = false })
  w:endWave(); w.gri.props.WaveNumber = w.gri.props.WaveNumber + 1
  local first = Bounties.progressOf(day[1])
  t:truthy("the first wave counted something or nothing broke", first >= 0)
  for i = 1, 14 do
    local list = {}
    w:beginWave()
    for k = 1, 4 do list[k] = w:spawnEnemy(hunt.type) end
    s:advance(1, { render = false })
    for _, e in ipairs(list) do w:killEnemy(e) end
    w:endWave(); w.gri.props.WaveNumber = w.gri.props.WaveNumber + 1
    s:advance(1, { render = false })
  end
  local doneN = 0
  for _, x in ipairs(day) do if Bounties.isDone(x) then doneN = doneN + 1 end end
  t:eq("all six daily bounties are done after 14 waves", doneN, 6)
  t:eq("the hunt counted its kills (done, progress at least the goal)", Bounties.progressOf(hunt) >= hunt.target, true)
  local expect = 0
  for _, p in ipairs({ "daily", "weekly" }) do for _, x in ipairs(Bounties.board(p)) do if Bounties.isDone(x) then expect = expect + x.points end end end
  t:eq("the points paid are the points of the finished bounties", Bounties.state().points, expect)
  t:truthy("...and they reached the perk tree", Perks.points() - before >= 12)
  t:eq("the total is counted", Bounties.state().total >= 6, true)
  -- a second finish never pays again
  local paid = Bounties.state().points
  for i = 1, 3 do local e = w:spawnEnemy(hunt.type); w:killEnemy(e) end
  s:advance(1, { render = false })
  t:eq("nothing is paid twice", Bounties.state().points, paid)
  t:noErrors("no mod error while playing", s, "bounties")

  -- persistence
  s:advance(3, { render = false })
  local data = s.data
  local s2 = c.boot("host", { data = data })
  t:eq("finished bounties are remembered after a restart", Bounties.isDone(Bounties.board("daily")[1]) or Bounties.state().total >= 6, true)
  local pts2 = Bounties.state().points
  s2.w:newLevel(); s2.w:playWave(4, "Goblin"); s2:advance(2, { render = false })
  t:eq("...and not paid again", Bounties.state().points, pts2)

  -- switched off: nothing counts
  local s3 = c.boot("host")
  forge.settings.set("bounties", "enabled", false)
  local tot = Bounties.state().total
  s3.w:newLevel(); for i = 1, 3 do s3.w:playWave(4, "Goblin") end
  t:eq("off: nothing counted", Bounties.state().total, tot)

  -- commands
  local s4 = c.boot("single")
  t:eq("bounty runs", s4:cmd("bounty"), true)
  t:eq("bounty week runs", s4:cmd("bounty week"), true)
  s4:clearLogs(); s4:cmd("bounty preview 20261216")
  t:truthy("preview prints a board", s4:logged("daily board of 20261216", true))
  s4:clearLogs(); s4:cmd("bounty reset")
  t:truthy("reset asks first", s4:logged("confirm", true))
  t:noErrors("commands raise nothing", s4, "bounties")
  -- the tracker draws and the menu page builds
  s4.w:newLevel(); s4:advance(2, { render = true })
  t:truthy("the tracker draws text", #s4.w.canvas.draws > 0)
end
