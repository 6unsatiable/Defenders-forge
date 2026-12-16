-- speedrun.lua (staged): the clock, splits per wave, personal bests per category, ghost (pb / best segments), DNF, short runs, export through forge.fs, persistence.
return function(c)
  local t = c.t
  local s = c.boot("host")
  t:eq("time format under a minute", SpeedRun.format(7.34), "7.3")
  t:eq("time format over a minute", SpeedRun.format(125.5), "2:05.5")
  t:eq("signed ahead", SpeedRun.format(-2.26, true), "-2.3")
  t:eq("rounds before splitting minutes", SpeedRun.format(59.96), "1:00.0")
  t:eq("signed behind", SpeedRun.format(61, true), "+1:01.0")
  local w = s.w
  w.gri.props.FinalWaveNumber = 5
  -- one run: n waves of `secs` each, then the win
  local function run(waves, secs, win)
    w:newLevel(); s:advance(3, { render = false })
    Progress.run().tag = "Tutorial"        -- the test world has no readable mission tag
    for i = 1, waves do
      w.gri.props.WaveNumber = i
      w:beginWave(i); s:advance(secs, { render = false }); w:endWave(); s:advance(1, { render = false })
    end
    if win then s:fire("DunDefGameReplicationInfo.DoLevelVictory", w.gri, {}) else s:fire("Main.ShowGameOver", w.main, {}) end
    s:advance(1, { render = false })
  end
  local CAT = "Tutorial|d1|w5"
  run(4, 10, true)
  local cur = SpeedRun.current()
  t:eq("the category is level, difficulty and final wave", SpeedRun.category(), CAT)
  t:eq("four splits", #cur.splits, 4)
  t:near("split 1 is about 10 s", cur.splits[1], 10, 0.2)
  t:truthy("splits grow", cur.splits[2] > cur.splits[1] + 9 and cur.splits[4] > cur.splits[3] + 9)
  local pb1 = SpeedRun.pb(CAT)
  t:truthy("the first win is a best", pb1)
  t:near("the best is the run time (about 4 x 11 s)", pb1.total, 44, 1.5)
  t:eq("the clock stopped at the end", cur.finished, true)
  local frozen = SpeedRun.elapsed()
  s:advance(5, { render = false })
  t:eq("a finished run's clock stands still", SpeedRun.elapsed(), frozen)
  -- a faster run beats it, with a ghost delta
  run(4, 8, true)
  local pb2 = SpeedRun.pb(CAT)
  t:truthy("the faster run is the new best", pb2.total < pb1.total - 5)
  t:eq("it is flagged", SpeedRun.current().newPb, true)
  t:truthy("the new best was announced", s:logged("NEW BEST", true))
  -- a slower run is not a best
  run(4, 14, true)
  t:near("a slower run keeps the best", SpeedRun.pb(CAT).total, pb2.total, 1e-9)
  t:truthy("...and is behind it", SpeedRun.delta() > 0)
  -- ghost best: the sum of the best segments
  forge.settings.set("speedrun", "ghost", "best")
  local seg = SpeedRun.records().seg[CAT]
  t:eq("four best segments", #seg, 4)
  t:truthy("a best segment is at most the fastest run's wave", seg[1] <= pb2.splits[1] + 0.01)
  local g = SpeedRun.ghostSplit(CAT, 3)
  t:near("ghost best at wave 3 is the sum of three segments", g, seg[1] + seg[2] + seg[3], 1e-9)
  forge.settings.set("speedrun", "ghost", "off")
  t:eq("ghost off: no delta", SpeedRun.delta(), nil)
  forge.settings.set("speedrun", "ghost", "pb")
  -- DNF and short wins
  local before = SpeedRun.pb(CAT).total
  run(2, 1, false)
  t:eq("a game over is a DNF in the history", SpeedRun.records().history[1].victory, false)
  t:near("a DNF is never a best", SpeedRun.pb(CAT).total, before, 1e-9)
  run(2, 1, true)
  t:near("a win with fewer than 3 waves is not recorded as a best", SpeedRun.pb(CAT).total, before, 1e-9)
  t:truthy("...but it is in the history", SpeedRun.records().history[1].victory)
  forge.settings.set("speedrun", "min_waves", 1)
  run(1, 1, true)
  t:truthy("min_waves 1 records a one-wave win as a best of its own category", SpeedRun.pb(CAT) and SpeedRun.pb(CAT).total <= before)
  -- history length
  forge.settings.set("speedrun", "keep_runs", 3)
  run(3, 1, true); run(3, 1, true)
  t:eq("the history is capped", #SpeedRun.records().history, 3)
  -- the screen
  w:newLevel(); s:advance(3, { render = false }); w:beginWave(1); s:advance(2, { render = false }); s:frame(1 / 30, true)
  local text = {}
  for _, d in ipairs(w.canvas.draws) do if d.fn == "DrawTextShadowed" then text[#text + 1] = tostring(d.args[1]) end end
  t:contains("the timer is drawn with the wave being played", table.concat(text, "|"), "W1")
  t:noErrors("no mod error", s, "speedrun")
  -- export through forge.fs
  s:cmd("speedrun export")
  local f = s.files.replays.speedrun_bests
  t:truthy("a bests file was written to the replays area", f)
  t:contains("...with the format tag", f.text, "defenders-forge-speedrun-1")
  t:contains("...and the category", f.text, CAT)
  t:eq("the text is balanced JSON", select(2, f.text:gsub("{", "")), select(2, f.text:gsub("}", "")))
  t:eq("the text has no raw control characters", f.text:find("[%c]") == nil, true)
  forge.settings.set("speedrun", "export_on_pb", true)
  s.files.replays.speedrun_bests = nil
  SpeedRun.records().pb[CAT] = nil
  run(4, 3, true)
  t:truthy("export_on_pb writes after a new best", s.files.replays.speedrun_bests)
  -- persistence
  s:advance(3, { render = false })
  local s2 = c.boot("host", { data = s.data })
  t:truthy("bests survive a restart", SpeedRun.pb(CAT))
  t:truthy("the history survives a restart", #SpeedRun.records().history > 0)
  -- off
  forge.settings.set("speedrun", "enabled", false)
  s2.w:newLevel(); s2.w:playWave(1)
  t:eq("off: no run is timed", SpeedRun.current(), nil)
  -- commands
  forge.settings.set("speedrun", "enabled", true)
  for _, line in ipairs({ "speedrun", "speedrun status", "speedrun splits", "speedrun pbs", "speedrun history", "speedrun ghost", "speedrun ghost best", "speedrun help" }) do t:eq("'" .. line .. "' runs", s2:cmd(line), true) end
  s2:cmd("speedrun reset")
  t:truthy("reset asks first", SpeedRun.pb(CAT))
  s2:cmd("speedrun reset confirm")
  t:eq("reset confirm clears the bests", SpeedRun.pb(CAT), nil)
  t:noErrors("no mod error after the commands", s2, "speedrun")
  -- a client has its own clock
  local sc = c.boot("client")
  sc.w:newLevel(); sc.w:playWave(1)
  t:truthy("a client times its run too", SpeedRun.current() ~= nil)
end
