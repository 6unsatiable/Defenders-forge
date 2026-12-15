-- Title: Refill mana with F5
-- Level: beginner
-- What it does: F5 (an unused splitscreen command) fills your mana bar.
-- Uses: forge.hook, call:block, call:self, obj:get, obj:set, forge.call
forge.hook("DunDefPlayerController.ControlEmulatorPlayer4", function(call)
  call:block()
  local pc = call:self()
  pc:set("ManaPower", pc:get("MaxManaPower"))
  forge.call(pc, "NotifyManaChanged", true)
  forge.log("mana refilled")
end)
