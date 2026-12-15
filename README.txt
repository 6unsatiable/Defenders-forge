Defender's Forge - Dungeon Defenders mod tool (version 0.3.0)
=============================================

Start:  double-click "Start Mod Tool.bat" (needs Node.js 22 or newer).
        Your browser opens http://localhost:8777. Keep the black window open.

Use:    pick an item, edit it on the right, watch the preview.
        Edits are saved automatically but do NOT touch the game until you press
        "Apply to game" (close the game first).
        "Restore original game" puts the shipped files back.
        "Export" / "Import" save and load your edits as a mod file.

Good to know
 * You are editing item TEMPLATES. Items you already own keep the stats stored
   in your save; test with newly dropped or bought items.
 * Drops are randomised around the template values.
 * The 3D view and tint are an approximation of the in-game materials. Models are
   shown in their rest pose, without particles.
 * Backups live in ModTool\data\backup. Do not delete them while mods are applied.
 * Only the English (INT) files are modded.
 * Playing online with modded files can desync or get you removed by other players.

Heroes, glow and game rules
 * "Heroes" tab: costumes, color presets, health, speed, jump, size, abilities
   and material (shader) values per class.
 * One-click effects follow the old color mods: brightness far above 1 glows,
   huge negative values go pitch black. Not yet confirmed in game on this copy.
 * Heroes already in your save keep their colors. Make a new one to see changes.
 * "Game rules" (top bar): the jump, damage, loot and enemy multipliers were
   removed. The game does not read them from its ini, so they never worked.
   If an older version wrote them, Apply or Restore puts the original values back.
 * Hero colors stay between 0 and 2. The game sends a hero back to the main
   menu when a color channel is outside that range.
 * Jump Z, Air Control and Draw Scale on a hero are experimental.

My items (your save)
 * "My items" edits your heroes and owned items, and can put new items in your
   item box. Default item templates are not touched.
 * Close the game first. Press "Write to save". Every write backs up the save to
   ModTool\data\save-backups, and "Undo last save" puts it back.
 * The game only saves at certain points; if progress is missing, play to a wave
   end or return to the Tavern before quitting.
 * One value in the save header is not understood and is copied unchanged.
 * The page checks your save against the game's own rules: BLOCK stops a write
   (some can be written anyway after a warning), FIX is repaired automatically
   when you write (for example hero colors outside 0 to 2), WARN is advice.
   "Repair now" writes only the automatic repairs.

Live editing (changes while the game runs)
 * Start the game with "Play with Live Editing.bat". Your game is set to Run as
   administrator, which blocks the tool; this starts it normally, once.
 * Press "Live: off" in the tool to turn it on. Edits then go into the running
   game as you make them. Undo and Reset put the old values back.
 * It changes memory only: restarting the game clears it. Anything the game
   saves while you play (your hero, owned items) can keep a change.
 * Numbers, colors, checkboxes and part swaps work; names and text do not.
 * Some things only show on newly spawned things (enter a new level), and
   material glow values may not redraw until then.

Forge loader (in-game mods)
 * Binaries\Win32\dinput8.dll is the Forge loader; the game loads it at startup and
   it passes everything through to Windows' own dinput8.dll. Delete that file to remove it.
 * Mods are Lua files in Binaries\Win32\ForgeMods\mods and reload while the game
   runs. See ModTool\MODDING.md. Settings: ForgeMods\forge.ini. Log: ForgeMods\forge.log.
 * Start the game with "Play with Live Editing.bat" (runs it without administrator
   rights, which the live editor and loader tests need; it changes no Windows setting).
 * Startup: the launcher's Play button and the startup videos are skipped (the three
   videos are hidden only while the game starts, then put back). Story movies are
   skipped by the skipmovies mod.
 * If the game build is not the one the loader was made for, it switches hooks off.
 * Source: ModTool\loader (build.sh; needs llvm-mingw and Lua in %USERPROFILE%\tools).
   Ready-made current builds: ModTool\loader\prebuilt (used when loader\build does not exist).


Single-file programs
--------------------
dist\defenders-forge-win-x64.exe (Windows) and dist\defenders-forge-linux-x64 (Linux) run the editor without installing Node.
Put them in the game folder or run them with --game "<folder containing UDKGame>". --help lists the options.
Rebuild with 'Build Executables.bat'.

32-bit and 64-bit builds
 * The game exists twice: Binaries\Win32 and Binaries\Win64. Each has its own loader (dinput8.dll),
   its own ForgeMods folder (mods, forge.ini, forge.log, packages.json) and its own hero save.
 * Mods page: the 32-bit / 64-bit switch at the top picks the build (remembered). "Copy to the other build"
   copies one mod; "Sync all mods to the other build" copies missing or newer mods and never deletes. The on/off
   switches in forge.ini are NOT copied. A file that gets replaced is moved to mods-removed first.
 * "DunDefGame.exe running" means a game of either build: both are called DunDefGame.exe.
 * Saves: My items page, "Sync 32/64-bit". Merge keeps the more advanced hero (by name and class) and unites
   the item boxes by item id; "Make both match the newer one" and the two copy buttons copy a whole save.
   Close the game first. Every sync backs up both builds to ModTool\data\save-backups\sync-<time>, writes
   .dun, .dun.bak and SteamData, reads everything back, and "Undo last sync" restores it.
 * Command line (for batch files): node server\sync-saves.js [--auto|--32to64|--64to32] [--merge|--newest]
   [--force] [--quiet]. Exit 0 = done or nothing to do, 2 = refused (game running, would lose progress), 1 = error.
 * Optional automatic sync: switch it on in the Sync panel (creates ModTool\data\auto-sync.on). Then
   "Play with Live Editing.bat" and "Play 64-bit with Mods.bat" merge the saves before the game starts.
   Off by default; needs Node.js.
 * Tests: node tests\all.js <empty work dir outside the game>.

Pages (top bar): Items editor, My items, Builds (hero build library and share codes), Mods, Workshop (packages, compatibility check,
safe mode), Missions, Dashboard (live game numbers), Dev tools, History and setup, Docs.
Safe mode: set SafeMode=1 under [Forge] in ForgeMods\forge.ini (or use the Workshop page) to start the game with no mods.
Documentation: docs\index.md, MODDING.md. Status and what is not verified: PROJECT_STATUS.md. Changes: CHANGELOG.md. Contributing: CONTRIBUTING.md.

License: MIT (see LICENSE).
