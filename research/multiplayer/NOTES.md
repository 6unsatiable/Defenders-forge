# Multiplayer lab notebook (2026-12-15)

Goal: make two Dungeon Defenders instances (one hosts, one joins by IP on 127.0.0.1) work, on this non-Steam copy with an offline Steam emulator.
Result: **achieved** (32-bit host, 64-bit client, loopback; also through the tool's Easy connect tunnel). Evidence below. Nothing of the DRM, launcher or Steam emulator was touched.

## Hypotheses, in the order tested

### H1 engine ini lost its net driver sections: REFUTED
* `UDKGame\Config\UDKEngine.ini` (the active file) has `[Engine.Engine] NetworkDevice=IpDrv.TcpNetDriver` and a `[IpDrv.TcpNetDriver]` section (ConnectionTimeout, NetServerMaxTickRate 60, `NetConnectionClassName=IpDrv.TcpipConnection`); `DefaultEngine.ini` has the same; `Engine\Config\BaseEngine.ini` too. `IpDrv.upk`, `OnlineSubsystemSteamworks.upk`, `OnlineSubsystemPC.upk` are all in `CookedPCConsole`.
* This engine build (v6262, UDK of 2010/2011) has **no `NetDriverDefinitions` / `GameNetDriver` mechanism**: neither name occurs in the exe (ASCII or UTF-16). `GameEngine.NamedNetDrivers` is a script property the native code never fills. That is why it is always empty and why "GameNetDriver" is not a name. This explains the first findings; it is not a bug.
* The exe reads `Engine.Engine.NetworkDevice` (UTF-16 string `engine-ini:Engine.Engine.NetworkDevice` at three code sites: listen, connect, pending level). No ini change was needed or made (UDKGame\Config is byte-identical to the backup).

### H2 online subsystem blocks session creation: partly true, not the cause of "no port"
* `GameEngine.GetOnlineSubsystem()` returns `OnlineSubsystemSteamworks` (hard-wired; `DefaultOnlineSubsystemName=` is empty in UDKEngine.ini and does not matter). Private Match creates a session through it and it works (the Internet list shows the stale session afterwards).

### H3 native code stripped: REFUTED, found the real cause (a global "use Steam net driver" flag)
* Disassembly (llvm-objdump on `DunDefGame.exe`, 32-bit, `UWorld::Listen` at 0x953f50): it picks the net driver class name like this
  `edi = "OnlineSubsystemSteamWorks.SteamWorksNetDriver"; if (flag == 0) edi = "engine-ini:Engine.Engine.NetworkDevice"; cls = StaticLoadClass(UNetDriver, edi)`.
  The listen path (`NetAlready` error string), the connect path (`NetOpen`, pending level) and a third site use the same test. The 64-bit exe has the same code (`cmp dword ptr [rip+..],0` + `cmovne`, flag at RVA 0x13bd0d0; 32-bit flag at VA 0x011063cc).
* The only writer of the flag is the engine start-up (0x4b88a3): it is set to 1 for every start except when the command line contains `EDITOR`. So the game **always** uses `SteamWorksNetDriver`, which talks through Steam's sockets. With the offline Steam layer (tenoke) those sockets do not exist, so: no bound port while hosting (observed), `Error initializing network layer.` when joining (observed). Both observations from the first findings are explained.
* Fix (a legitimate runtime setting of an engine variable, not DRM): the loader's new `forge.netdriver("ip")` clears the flag (found by its code pattern, verified against the string, 32 and 64-bit). The engine then loads `IpDrv.TcpNetDriver` from the ini: **UDP, port 7777**.
* Evidence: after `forge.netdriver("ip")`, `ClientTravel("MenuLevel?listen")` gave `NetMode 2` and `netstat -ano`: `UDP 0.0.0.0:7777 *:* <game pid>`. Before: nothing.

### H4 a second window hangs at the splash: explained, no DRM involved
* The hung 64-bit process (pid sampled with a small stack walker, `scratchpad\tools\stk.cpp`): the main thread sits in a loop at RVA 0xa002ca..0xa002df: `call [device+0x80]; cmp eax, 0x88760868; jne ...; Sleep; jmp` = the render device returns **D3DERR_DEVICELOST** and the game sleeps and retries. Direct3D 9 only lets a device out of "lost" when its window is the foreground / active window. A second game started while the first one has the focus never gets it, so it spins at the splash ("not responding", no error) until the first window is closed or the second window is brought to the front.
* Fix: bring the new window to the foreground (`SetForegroundWindow` on its pid; `tests\frontpid.sh`). Then it loads at once (mods loaded 5 s later). No mutex, no file lock, no DRM involved. The 32-bit and 64-bit builds side by side worked with the same save files and the same install (no duplicate folder needed).
* Side effect to know: a window that is not in front can be device-lost again (the other game keeps running; the bridge of both answered while the other was in front).

## Real two-player session (what was seen)
* Host: 32-bit, menu path Play Online > Open > hero > Start! > Private Match > Yes: `NetMode 2`, `LobbyLevel_Normal` (Tavern), `netstat`: `UDP 0.0.0.0:7777`. Client: 64-bit, `ForgeJoin.join("127.0.0.1", 7777)` -> `NetMode 3` in the host's Tavern. Both see two player controllers / two replication infos / two pawns (the client has 1 controller, 2 pawns). `ForgeNet.mode()` 2 and 3; `mp.json` on the host: `{"mode":"host","netDriver":"ip","players":{"count":2,"max":4},"port":7777,...}`.
* Mission: `Maps.run("DD_Lev_02 easy")` on the host: both loaded `DD_Lev_02` (NetMode 2 / 3). Host `spawn` made an enemy that the client also had (1 / 1). Client `spawn` and `chaos now`: refused ("only works when you are the host"), nothing spawned. Host `chaos now`: "CHAOS: Pushovers" announced.
* Leave and re-join: client `ClientTravel("MenuLevel")`, then join again mid-mission: back in `DD_Lev_02` as NetMode 3, host sees 2 players. Host leaving: the client got the game's dialog "Connection Lost - Your connection to the host has been lost", and UDP 7777 closed.
* `hostpanel`: `host players` listed both players; `host diff 2` changed the host's `CurrentGameDifficulty` to 2 but the client kept 1 (NOT replicated in the Tavern); the host pushed 2 mod settings to the client (client log: "applied 2 setting(s) from the host"; the client's `settings.ini` was written).
* Hosting without the menu: from a fresh main menu (no hero chosen) `forgehost start` = `ClientTravel("LobbyLevel_Normal?listen")` gave a hosted Tavern with the saved hero, the mission table with the host options (Minimum Join Level, Lock Tavern Item Pickups) and UDP 7777.
* Easy connect tunnel (the tool's own, loopback with a local STUN responder, no network): host tunnel forwarding to 127.0.0.1:7777, joiner proxy on 127.0.0.1:<port>; the 64-bit game joined `127.0.0.1:<proxy port>`, ended in the Tavern as client, host had 2 players, tunnel counters ~60 KB in / ~43 KB out after 40 s.

## Bugs found by the first real multiplayer (fixed)
* `ForgeNet.isLocalPawn` compared object **paths**; in a real game all pawns (and all player controllers) print the same path `<Level>.TheWorld.PersistentLevel.DunDefPlayer`, so every pawn counted as "local": god mode protected everybody, on both sides. Now object identity (`==`), with `obj:id()` (new loader call: the object's address) as the tie-breaker.
* `hostpanel.lua` used the path as the key of its roster, votes and ready set: with two players the keys collided (one key for everybody). Now `obj:id()`.

## Not tested
* Real network (only loopback), more than 2 players, the real Steam client, repeated hosting 3+ times in one run (the first notes had "Game Creation Failed" with the Steam driver; with the ip driver hosting worked on every try in this session: four hostings, but not a stress test), password option (`?Password=`), the game's own "Join Game" list (it lists Steam sessions), cross-version (32/64) beyond this one pairing, playing a whole wave, what the Steam-driver switch does to Steam-only features (achievements, leaderboards: not checked; menus, heroes and missions ran normally).

## Tools used
`llvm-objdump` (from llvm-mingw), a Python PE parser, the loader's Lua reflection, `netstat -ano`, `tests\mousepid.sh` / `frontpid.sh` (real mouse clicks per process id), `tests\mpup.sh` (restart both games, host from the menu, join), `tools\stk.cpp` (thread stacks).
