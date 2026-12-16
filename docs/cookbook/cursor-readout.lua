-- Title: Where is the mouse pointer
-- Level: beginner
-- What it does: "cursor" logs where the pointer is, relative to the game window, and whether the window has focus. Returns nothing useful when the window cannot be found.
-- Uses: forge.cursor, forge.command, forge.log
forge.command("cursor", function()
  local c = forge.cursor()   -- { x, y, w, h, focused, visible } or nil
  if not c then forge.log("the game window was not found") return end
  forge.log(string.format("pointer at %d, %d of %d x %d%s%s", c.x, c.y, c.w, c.h, c.focused and "" or " (window not in front)", c.visible and "" or " (pointer hidden)"))
end)
