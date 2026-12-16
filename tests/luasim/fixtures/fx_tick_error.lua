local n = 0
forge.tick(function(dt) n = n + dt; if n > 1 then local x = nil; return x.field end end)
