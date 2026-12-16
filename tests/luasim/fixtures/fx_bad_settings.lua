-- settings the checks must object to
forge.settings.declare("fx_bad_settings", {
  range_off  = { type = "number", default = 5, min = 10, max = 20, label = "default below min" },
  no_limits  = { type = "int", default = 3, label = "no min and max" },
  no_label   = { type = "bool", default = true },
  big_step   = { type = "number", default = 1, min = 0, max = 2, step = 50, label = "step bigger than the range" },
})
-- the loader refuses this one; the mod swallows the error (the checks still see the declaration)
pcall(forge.settings.declare, "fx_bad_settings2", { pick = { type = "choice", default = "zzz", options = { "a", "b" }, label = "default not an option" } })
