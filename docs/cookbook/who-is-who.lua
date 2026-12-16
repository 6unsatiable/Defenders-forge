-- Title: Telling game objects apart
-- Level: intermediate
-- What it does: "whois" lists every enemy with its name, class, path and id. Many enemies share one path, so never use obj:path() as a key: use obj:id() (valid while the object lives) and compare objects with ==.
-- Uses: forge.all, forge.find, forge.command, forge.log, obj:name, obj:class, obj:path, obj:id, obj:isA, obj:get
forge.command("whois", function()
  local seen, count = {}, 0
  for _, enemy in ipairs(forge.all("DunDefEnemy")) do
    count = count + 1
    local id = enemy:id()
    if not seen[id] then seen[id] = enemy end
    if count <= 10 then
      forge.log(string.format("%s (%s) %s id %d health %s", enemy:name(), enemy:class(), enemy:path(), id, tostring(enemy:get("Health"))))
    end
  end
  local first = forge.all("DunDefEnemy")[1]
  if first then
    forge.log("the same object is equal to itself: " .. tostring(first == seen[first:id()]))
    forge.log("it is a pawn: " .. tostring(first:isA("Pawn")) .. ", a tower: " .. tostring(first:isA("DunDefTower")))
    local same = forge.find(first:path())   -- the first object with that path, maybe another enemy
    forge.log("forge.find(path) is the same object: " .. tostring(same == first))
  end
  forge.log(count .. " enemies")
end)
