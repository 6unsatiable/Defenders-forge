# Mods page

The **Mods** page (`/mods.html`) manages the Lua mods the loader runs.

## Build switch: 32-bit and 64-bit

The game exists twice: `Binaries\Win32` and `Binaries\Win64`. Each has its own loader, its own `ForgeMods` folder
(mods, `forge.ini`, `forge.log`) and its own hero save. The **32-bit / 64-bit** switch at the top picks the build and
is remembered.

* **Copy to the other build** copies one mod.
* **Sync all mods to the other build...** copies missing or newer mods and never deletes. The on/off switches in
  `forge.ini` are not copied. A file that gets replaced is moved to `mods-removed` first.

## The mod list

Each mod shows its name, whether it is on, which hooks and commands it registers and any risk notes. Use the switch
to turn a mod off (this writes `<mod>=0` under `[Mods]` in `forge.ini`). A mod file with the extension `.off`
is ignored by the loader.

* **Install mod...** adds a `.lua` file (validated; names may contain letters, digits, `_` and `-` only).
* The editor view opens the source, saves it, and the loader reloads within a second.
* Deleting moves the file to `mods-removed`; it is not erased.

## Packages (`.forgemod`)

A package is one zip with `mod.json` and `mods/<name>.lua`.

* **Export package...** bundles chosen mods with name, version, author and description.
* **Install package...** opens a review first: what is inside, which hooks and commands overlap with installed mods,
  anything risky, missing required packages and whether it is an update or an older version.
* Packages can be uninstalled again; their mods go to `mods-removed`.

`mod.json`:

```json
{ "format": 1, "id": "my-pack", "name": "My Pack", "version": "1.0", "author": "", "description": "",
  "mods": ["a", "b"], "depends": ["other-pack-id"], "conflicts": ["bad-pack-id"], "loader": 1 }
```

`ModTool\packages\` ships a starter package with all the example mods.

## forge.ini settings

Settings in `ForgeMods\forge.ini` apply within two seconds. See the [API reference](api-reference.md) for the list
the loader reads (`SkipLauncher`, `SkipIntro`, `Bridge`, `Structs`, `CrashTest`).

## Crash reports

When the game hits a fatal error the loader writes `ForgeMods\crash-<time>.txt` next to the log. It names the mod to
switch off first, lists the last game functions that ran and ends with the tail of `forge.log`. At most three reports
are written per run.
