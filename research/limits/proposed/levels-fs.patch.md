# Proposed loader change: `forge.fs` area `levels` (read-only)

Needed by `levels.lua` (runtime level scripts) to read `ForgeMods\levels\<name>.json`, the folder the Level editor deploys to. The Lua sandbox has no file access of its own, so without this
area the runner only runs scripts that another mod or the test bridge gives it with `Levels.define(tableOrJsonText)`. Not applied (the loader source belongs to the lead).

One line in `FsPick` of `loader/proxy.cpp`, next to the `waves` line, plus the error text:

```cpp
  else if (!strcmp(area, "waves")) out = {"waves", base + L"\\waves", false, true, 2u << 20, 40, true};
  else if (!strcmp(area, "levels")) out = {"levels", base + L"\\levels", false, true, 1u << 20, 40, true};   // runtime level scripts (levels.lua): read-only, <name>.json, lower-case names
  ...
  else luaL_error(L, "forge.fs: unknown area '%s' (replays, waves, levels, bosses, heroes or bridge)", area);
```

`FsArea` fields are `{name, dir, canWrite, canRead, cap, maxName, lowerOnly}` and the default extension is `.json`, so `forge.fs.read("levels", "cover_blocks")` reads `ForgeMods\levels\cover_blocks.json` and
`forge.fs.list("levels")` lists the folder. The script name rule of the Level editor (`a-z 0-9 _ -`, 1 to 40 characters) already fits `lowerOnly` and `maxName` 40.
Also update the `forge.fs` sentence in the comment above `FsArea`, and `docs/api-reference.md` (`node docs/build-docs.js`, `tests/docs-tests.js` checks it is current).

Checked offline: the patch above was applied to a COPY of `proxy.cpp` in a scratch folder and built with `loader/build.sh 32` (11 s, no warnings); that DLL was NOT run in the game (the auto mode refused a deployment of a loader binary built outside the lead's flow),
so the read itself is the same code path as `waves`, but untested for `levels`.
