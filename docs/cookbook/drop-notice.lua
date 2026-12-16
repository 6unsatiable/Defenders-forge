-- Title: Announce item drops
-- Level: intermediate
-- What it does: logs the name and quality of every item that drops. The item fills in a moment after PostBeginPlay, so the hook only remembers the drop and a timer reads it half a second later.
-- Uses: forge.after, forge.timer, forge.call, forge.log, call:self, obj:get
local pending, scheduled = {}, false

forge.after("DunDefDroppedEquipment.PostBeginPlay", function(call)
  pending[#pending + 1] = call:self()
  if #pending > 60 then table.remove(pending, 1) end
  if scheduled then return end
  scheduled = true
  forge.timer(0.5, function()
    scheduled = false
    local list = pending
    pending = {}
    for _, drop in ipairs(list) do
      local ok, item = pcall(function() return drop:get("MyEquipmentObject") end)   -- the drop may be gone already
      if ok and item then
        local name = tostring(item:get("UserEquipmentName") or "")
        if name == "" then name = tostring(item:get("EquipmentName") or "item") end
        local quality = forge.call(item, "GetNameIndex_QualityDescriptor")
        forge.log(string.format("dropped %s (quality index %s)", name, tostring(quality)))
      end
    end
  end)
end)
