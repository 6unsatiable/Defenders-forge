Live probes for struct and list access (Structs=1). Run them in the real game, in order, through the test bridge
(Bridge=1 in forge.ini): copy one file to ForgeMods\bridge\<name>.lua, read ForgeMods\bridge\<name>.out. Each file
prints PASS / FAIL lines and finishes with a summary line "RESULT pNN: n/m checks".

Before the first probe: set  Structs=1  under [Forge] in forge.ini (Win32 and/or Win64 ForgeMods), then reload mods
(touch a mod file or type "forge reload" in the console). Run p00 first: it must say structs are ON.

p01..p03 need the main menu or any state with the hero manager (ViewportClient.TheHeroManager exists from the menu on).
p04, p06 need a hero with equipment (in a lobby or mission). p05 needs a mission running (DunDefMapInfo exists).
After p03 and p06 the "cleanup" blocks restore the lists; run them even if a check failed.

Failure meaning: any FAIL line, a Lua error text in the .out file, or a crash/hang. After a FAIL do not continue to later
probes; send the .out and the tail of forge.log (look for "ERROR 0x" lines from the crash logger).
