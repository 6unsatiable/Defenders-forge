-- Title: Swallow a key press
-- Level: intermediate
-- What it does: the F7 key does nothing in the game while the "Swallow F7" setting is on. Shows how to read a key and block its press, repeats and release.
-- Uses: forge.hook, forge.settings.declare, forge.settings.get, call:get, call:block
local KEY = "F7"
forge.settings.declare("swallowkey", {
  on = { type = "bool", default = true, label = "Swallow F7" },
}, { label = "Swallow a key" })

local held = false   -- true while we took the press, so the repeats and the release are taken too
forge.hook("Console.InputKey", function(call)
  if call:get("Key") ~= KEY then return end
  local event = call:get("Event")   -- 0 pressed, 1 released, 2 repeat
  if event == 0 then held = forge.settings.get("swallowkey", "on") end
  if held then call:block(true) end   -- block(true), a plain block() is not enough for key events
  if event == 1 then held = false end
end)
