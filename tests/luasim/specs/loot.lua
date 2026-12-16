-- loot.lua: drop / reroll / upgrade / junk commands on the item box (Structs=1 handles).
return function(c)
  local t = c.t
  local s = c.boot("host")
  local w = s.w
  local box = w.hm.props.ItemBoxEquipments
  t:eq("the item box starts empty", #box, 0)
  s:cmd("drop rare sword 2")
  t:eq("'drop rare sword 2' makes two items", #box, 2)
  t:truthy("...built from sword templates", tostring(box[1].props.EquipmentName):find("Broadsword") ~= nil, box[1].props.EquipmentName)
  t:near("'rare' means quality 1.0", box[1].props.Quality, 1.0)
  s:cmd("drop legendary pet")
  t:eq("a pet drop", #box, 3)
  t:near("legendary quality is 2.0", box[3].props.Quality, 2.0)
  s:cmd("drop 0.3 mask")
  t:near("a number is the quality itself", box[4].props.Quality, 0.3)
  s:cmd("drop nonsense")
  t:eq("an unknown rarity drops nothing", #box, 4)
  t:truthy("...and says so", s:logged("unknown word", true))
  s:cmd("drop epic weapon 50")
  t:truthy("the count is limited to 10 per command", #box <= 14, #box)
  -- floor drop does not go into the box
  local n0 = #box
  forge.settings.set("loot", "floor", true)
  s:cmd("drop rare sword")
  t:eq("floor=true leaves the item on the ground", #box, n0)
  forge.settings.set("loot", "floor", false)
  -- upgrade
  local last = box[#box]
  last.props.Level = 1; last.props.MaxEquipmentLevel = 8
  s:cmd("upgrade last 5")
  t:eq("'upgrade last 5'", last.props.Level, 6)
  s:cmd("upgrade last 50")
  t:eq("an upgrade never goes above the item's max level", last.props.Level, 8)
  s:cmd("upgrade last max")
  t:eq("...and 'max' stays there", last.props.Level, 8)
  -- reroll keeps the level and the best roll
  last.props.Level = 5
  local before = last.props.WeaponDamageBonus
  s:cmd("reroll last")
  t:eq("reroll keeps the level", last.props.Level, 5)
  t:truthy("reroll never makes the item worse than before... or equal at best", last.props.WeaponDamageBonus >= before - 0)
  -- junk
  local items = {}
  for i = 1, #box do items[i] = box[i] end
  items[1].props.Quality = 0.05; items[2].props.Quality = 0.05; items[2].props.bIsLocked = true
  s:cmd("junk 100")
  t:eq("'junk' only lists: nothing sold", #box, #items)
  t:truthy("...and names the junk", s:logged("below rating 100", true))
  local n1 = #box
  s:cmd("junk 100 sell")
  t:eq("'junk 100 sell' sold the unlocked junk", #box, n1 - 1)
  t:truthy("a locked item is never sold", (function() for _, it in ipairs(box) do if it == items[2] then return true end end end)())
  -- auto junk after a wave
  forge.settings.set("loot", "auto_junk", true)
  items[3].props.Quality = 0.01
  local nb = #box
  w:beginWave(); w:endWave()
  t:truthy("auto_junk sells after a wave", #box < nb, nb .. " -> " .. #box)
  -- settings limits
  forge.settings.set("loot", "count", 99)
  t:eq("count is clamped to 10", forge.settings.get("loot", "count"), 10)
  t:truthy("declared settings have labels", forge.settings.definition("loot", "rarity").label == "Drop rarity")
  t:noErrors("host: no errors", s)
  -- other modes run the same commands
  local sp = c.boot("single")
  sp:cmd("drop rare sword")
  t:eq("single player: drop works", #sp.w.hm.props.ItemBoxEquipments, 1)
  t:noErrors("single player: no errors", sp)
  -- a client may not make items
  local cl = c.boot("client")
  cl:cmd("drop rare sword")
  t:eq("client: drop is refused", #cl.w.hm.props.ItemBoxEquipments, 0)
  t:truthy("client: ...with a message", cl:logged("only works when you are the host", true))
  t:noErrors("client: no errors", cl)
end
