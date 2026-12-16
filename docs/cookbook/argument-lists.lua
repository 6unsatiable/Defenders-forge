-- Title: Read a list argument of a hook
-- Level: advanced
-- What it does: logs the number of items in a list argument of a hooked function with call:list (a copy as a Lua table, Structs=1). The hook here is Console.InputKey only because it always fires; point it at a function that has a list argument.
-- Uses: forge.after, forge.log, call:list, call:get
local tried = false
forge.after("Console.InputKey", function(call)
  if tried then return end
  tried = true
  local ok, items = pcall(function() return call:list("Key") end)   -- "Key" is not a list: the call raises an error, which shows why you wrap it
  forge.log(ok and ("items: " .. #items) or ("not a list argument: " .. tostring(items)))
  forge.log("Key argument: " .. tostring(call:get("Key")))
end)
