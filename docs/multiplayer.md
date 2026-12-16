# Multiplayer and Easy connect

New to this? Start with the short walk-through [Host a game with a friend](tutorial-host-with-friend.md). This page is the full reference.

This guide is for a copy of Dungeon Defenders that does not run through Steam, so there is no Steam friends list or server browser.
Players connect by **address** (an IP and a port). The tool's **Play** page (top bar) makes that easy: invite codes, a mod compatibility
check, one-click join, a host helper and an optional lobby list you host yourself.

**Honest status (updated 2026-12-15, evening).** Multiplayer **works** on this copy, verified with two real game windows on one PC over loopback: one game hosts from its own menu
(or with `forgehost start`), the other joins `127.0.0.1:7777` and plays (32-bit host, 64-bit client), also through the tool's Easy connect tunnel. What was wrong: the engine always uses the Steam net driver, which a copy without Steam does not have,
so hosting opened no port and a join gave "Error initializing network layer." The new loader call `forge.netdriver("ip")` (applied by `forgejoin.lua`, setting `netdriver`, default `ip`) switches the engine to its normal UDP driver; the game then listens on **UDP 7777**.
The second window that "hung at the splash" was a Direct3D "device lost" loop: it needs to be brought to the front (section 8b). **Not tested:** a real network (only loopback), more than two players, the real Steam client, a password, playing through whole waves. You need the loader of 2026-12-15 evening or newer (`loader\prebuilt`) and the `forgejoin` mod.

## 1. Quick start

**Host**
1. Start the game and host through the game's own menu: Play Online, Open, choose your hero, Start!, **Private Match**, Yes (the Tavern is a "listen" game with NetMode 2; the game now listens on **UDP 7777**, section 8b). Or, from the main menu, type `forgehost start` in the console (F1): the same Tavern without the menu clicks.
2. Make your address reachable (section 3).
3. Play page, *Host* tab: type your public address (or pick a local one for LAN/VPN), the port (7777), press **Make invite code**, send the code to your friends.

**Join**
1. Play page, *Join* tab: paste the invite code (or type `203.0.113.5:7777`) and press **Check**.
2. Read the verdict. *Compatible* means same game build and same mods. Missing mods can be installed from Workshop packages on your PC (**Install missing mods**).
3. Press **Join**. With the game running and the test bridge on, the tool sends one fixed script that calls `ForgeJoin.join` (travel to the address with `PlayerController.ClientTravel`). Otherwise it shows the exact steps and a ready-to-paste console command: open the game console (F1 with the Forge mods) and type `forgejoin 203.0.113.5:7777`. The game's own console command `open <address>` does nothing in this game, so it is not used. You arrive in the host's Tavern as a client (`ForgeNet.mode()` 3); the host picks the mission there. From the main menu the same works (the menu has a player controller). The game's own in-game route is Play Online > Custom Match (the Network Multiplayer list with Join Game), which lists Steam sessions, not addresses.

## 2. Invite codes

`DDJ1-XXXXX-XXXXX-...` is a deflated JSON document plus a 4-byte checksum, written in base32 in groups of five. It holds: address and port, optional
map / mode / difficulty / display name, game build id, mod-set hash, optional mod list (name, version, 8-hex content hash) and a "has password" flag.
It never holds the password, files or your user name. Pasting a whole chat message is fine: the tool finds the code inside it. A code that was
cut or mistyped is refused (checksum). Untick *Put the mod list in the invite code* on the Host tab for a short code (about 80 characters); a
code with 25 mods is about 800 characters.

## 3. Making yourself reachable

The game's port is **7777, UDP only** (measured with `netstat -ano` while hosting: `UDP 0.0.0.0:7777`, no TCP socket). Forward **UDP** 7777; TCP is not needed. The game binds every interface (0.0.0.0).

* **Same network (LAN)**: use a local address from the *Local addresses* list (for example `192.168.1.20`). Allow the game through the Windows firewall when it asks.
* **Over the internet (port forwarding)**: in your router forward UDP 7777 to your PC's local address, allow `DunDefGame.exe` in the Windows firewall, and give friends your public address (search "what is my IP" yourself in your browser; the tool does not look it up on a third-party site). Many ISPs use carrier-grade NAT, in which case forwarding is impossible; use a VPN overlay.
* **VPN overlay (easiest, no router work)**: ZeroTier, Radmin VPN or Tailscale give every player a private address that works as if you were on one LAN. Everybody installs the same overlay, joins the same network, and you use the overlay address as the host address. No port forwarding is needed.

## 3b. Easy connect (no port forwarding, no accounts, nothing to download)

Easy connect is a UDP tunnel between two copies of this tool. It runs inside the tool in the background while a session is open and stops when you close it or the tool.
It is **off** until you switch it on in *Settings, Easy connect* (the page shows exactly what it sends first). The game talks UDP on its game port
(7777). **Checked against the real game on 2026-12-15 (loopback, local STUN responder, no network): the hosting game (32-bit) listened on UDP 7777, the tool's host tunnel forwarded to it, and the 64-bit game joined the joiner's proxy port, entered the host's Tavern as a client and the host counted two players (about 60 KB in and 43 KB out in 40 s).** Real routers, NATs and the relay were not tested with the game.

**What it sends, and to whom**
* One small standard STUN request (RFC 5389) from your PC to the STUN servers in Settings. They see your public IP address and port, nothing else. The default list is `stun.l.google.com:19302`, `stun.cloudflare.com:3478` and `stun1.l.google.com:19302` (Google and Cloudflare); you can replace it or empty it.
* Your friend sees your public IP address (that is how a direct connection works). If you use a lobby server, it sees your address and a short-lived random session id, plus up to four candidate addresses; it stores them in memory only, for about a minute after your last refresh.
* While open: one UDP socket on a random port on your PC, the joiner's proxy on `127.0.0.1` only, and one loopback socket per friend on the host. Nothing listens on a fixed public port. The Windows firewall may ask once about the program.
* Disk: only the settings (`data\tunnel.json`). No address of a friend, a candidate or a peer is ever written to disk or to a log.

**Host**
1. Open a level through the game's *Start Game* menu.
2. Play page, *Host* tab, *Easy connect* card: **Start Easy connect**. The card shows the NAT verdict ("Direct connection likely / unlikely / cannot be predicted"), the lobby state, friends, route, latency and bytes.
3. **Copy invite code** (or *Make invite code*): the code now also holds the tunnel key and your candidate addresses. Send it to friends.
4. Without a lobby server a friend sends you a short **reply code** (`DDR1-...`); paste it into *Reply code from a friend* and press **Accept**.

**Join**
1. Join tab: paste the invite, press **Check**, then **Join with Easy connect**. The tool connects (about a second to fifteen seconds), then sends the game `open 127.0.0.1:<local port>` (or shows the command to type).
2. If the invite names a lobby server you did not configure, you are asked first; declining continues in manual mode (you get a reply code to send to the host and the tool keeps trying for 3 minutes).
3. The card shows *Direct* or *Relayed (higher latency)*, latency and bytes. **Disconnect** closes everything.

**How it works**
* STUN on the tunnel socket reports the public address and port; two servers show whether the router keeps one public port for all destinations (endpoint independent: hole punching likely) or makes one per destination (symmetric: unlikely).
  The tool cannot see the router's *filtering* rules (that needs RFC 5780 servers), so "likely" is a prediction, not a promise.
* The invite holds a random 128 bit secret. HMAC-SHA256 keys derive from it. Every packet carries a type, a direction flag, a 32 bit peer id, a 64 bit sequence number and an 8 byte MAC. The receiver checks the MAC, the direction (a packet cannot be reflected back), a replay window and per peer packet and byte rate limits, and answers only authenticated packets (no amplification).
  Game payload is authenticated but **not encrypted** (the game's own traffic is not either).
* Both sides send punch packets to each other's candidates at once; candidates come through the lobby (`/tunnel/*`, long poll) or by hand (invite plus reply code). The host also punches toward a joiner as soon as it learns its candidates, so a symmetric host can still reach a full cone joiner.
* Datagrams larger than 1177 bytes are dropped and counted (UE3 packets are about 512 bytes at most); frames never exceed 1200 bytes, so no IP fragmentation.
* Keepalive pings (default 8 s) keep the router's hole open and measure latency. A peer silent for 30 s is dropped; a joiner silent for 30 s starts connecting again.
* If no direct path appears within about 5 s and the lobby advertises a relay, the joiner starts using the relay and keeps knocking on the direct path; it switches to direct as soon as it works. The status says *Relayed (higher latency)*.

**Lobby server with relay** (the operator's choice, opt-in)
```
node tools/lobby-server.js --port 8780 --bind 0.0.0.0 --relay --relay-port 8781            # relay on UDP 8781 (open that UDP port)
node tools/lobby-server.js --relay --relay-host relay.example.com --relay-bps 262144 --relay-sessions 100
node tools/lobby-server.js --no-tunnel                                                      # directory only (no /tunnel/* routes)
```
Signalling: `POST /tunnel/host`, `POST /tunnel/join`, `GET /tunnel/poll`, `DELETE /tunnel/host` with header `X-Tunnel-Token` (a value derived from the invite secret; the secret itself never leaves the tools).
The relay forwards only frames whose MAC (made with that token) is valid and whose sequence number is fresh; everything else is dropped without an answer. Caps: bandwidth per session (default 256 KB/s), sessions (100), peers per session (16), 2 GB per session; no logging of any kind, no payload is looked at, nothing is written to disk.
Honest limit: anyone who can register a session (they choose their own token) can send payloads of their own through the relay to an address, so with a spoofed source address it works as a 1:1 reflector, limited by the per session and global bandwidth caps (it never answers or amplifies unauthenticated packets). Public operators should keep the caps low. Old captured frames cannot revive a departed peer (sequence floors).
It cannot read or forge the game traffic's own authentication (that key stays in the two tools). Over plain `http://` an eavesdropper on the path to the lobby can learn the session token (it can then use the relay for that session or fill the joiner list, but cannot join the game); use HTTPS in front of the lobby for a public server.
A lobby listing can show an *Easy connect* badge. The tunnel key is published in the listing only if the host ticks *Publish the tunnel key with my lobby listing* (then anyone who sees the listing can connect, like with a public address); otherwise friends need the invite code.

**Settings** (Play page, Settings, *Easy connect*): switch on, STUN servers, game port, local proxy port, max friends (1 to 16), allow relay, keepalive, direct-attempt timeout, silent-peer timeout, STUN timeout, packets per second per friend, share local network address (off), publish tunnel key (off), *Check my connection now* and reset. Changes apply the next time a session starts.

**When it will not work.** Both routers symmetric and no relay: no direct path exists (the card says so). Carrier-grade NAT (many mobile and some home ISPs) is usually symmetric. A relay needs a lobby server whose operator turned `--relay` on and whose UDP port is reachable.

**Alternatives (manual, nothing is downloaded or started by this tool).** Details below come from web searches and are **unverified**; check the projects' own pages.
* playit.gg: a free tunneling service with an agent program you install yourself; it gives you a public address that forwards to your game port. Needs an account. Pass the address it gives you as the *Public address* of the Host tab (a plain address invite).
* Radmin VPN: a free virtual LAN for Windows; everybody installs it and joins the same network, then you use the Radmin address as the host address (a plain address invite). Needs the program on every PC.

## 4. The compatibility check

The tool computes a **mod-set hash** from the enabled Lua mods on your PC (algorithm below) and the **game build id** (SHA-256 prefix of `DunDefGame.exe`).
Comparing with a host's code or lobby row gives:

| Verdict | Meaning |
|---|---|
| Compatible | same mods (and same game build if known) |
| Might work | you have extra mods the host does not list, or the game build id differs |
| Not compatible | a mod the host uses is missing here, or a mod's content differs |
| Mods not checked | a plain address: nothing is known about the host |

Missing mods, different mods (name, version, host hash versus yours) and extra mods are listed. *Install missing mods* looks for packages in the Workshop
folders that contain the missing mod names. It never downloads anything; if no package matches, ask the host for the `.forgemod` file and drop it on the Workshop page.
Client-only helpers (default: `dashboard`, `perfprobe`, `forgekeys`) are left out of the set; change the list in Settings.

### Mod-set hash (exact definition)

1. Take every `*.lua` file in the build's `ForgeMods\mods` folder whose switch in `forge.ini` `[Mods]` is not `0`, minus the ignore list. Names must match `[A-Za-z0-9_-]{1,40}`.
2. For each file: read the bytes, drop a UTF-8 BOM, turn `\r\n` and lone `\r` into `\n`, compute SHA-256 (lowercase hex, 64 characters). That is the mod's **content hash**; invites and lobbies carry its first 8 characters.
3. Sort the mods by lower-cased name (plain code-unit order). Build the text `name_lowercase + NUL + contenthash + "\n"` for each, concatenate, SHA-256 the text. That is the **mod-set hash**.
4. A mod's **version** is the first `-- version: 1.2` (or `-- @version 1.2`) comment in the first 4 KB of the file, otherwise empty.

Lua cannot read files, so the tool does this and writes `ForgeMods\bridge\modset.json` (see `MODDING.md`, *Multiplayer join helper*) for the Lua side to read.

## 5. Lobbies (optional, self-hosted)

There is **no default server**. Nothing in the tool contacts the internet unless you add a lobby URL in Settings; there is no public-IP lookup through a third party.

```
node tools/lobby-server.js --port 8780                      # local network or VPN
node tools/lobby-server.js --port 8780 --bind 0.0.0.0 --key mysecret   # private room, reachable by others
```

Options: `--bind`, `--key` (or env `LOBBY_KEY`: private room, every request needs it), `--ttl 90`, `--max 500`, `--per-ip 3`, `--rate 60` (requests per minute per address),
`--trust-proxy` (use the last `X-Forwarded-For` entry, the one your proxy appends, behind a reverse proxy), `--allow-ip-override`.
Run it where all players can reach it (a PC with a forwarded port, a small server, or a machine on your VPN overlay). If it faces the internet, put it behind HTTPS (a reverse proxy such as Caddy or nginx): the room key is a header.

API (all JSON, no CORS): `GET /list`, `POST /host` (register or heartbeat), `DELETE /host` (`{id, token}`), `GET /whoami` (the address the server sees you as).
Listings live in memory, expire 90 seconds after the last heartbeat, and a restart forgets them. Each listing holds only: display name, map, mode, difficulty,
players / max, game build id, mod-set hash, mod names with version and 8-hex hashes, port, password flag, your address and a random update token. Bodies are limited to 4 KB, 64 mods,
short strings; rate limits apply per address.

In the tool: Settings tab, add the URL (and the room key if you set one). Then:
* **Lobbies** tab: list, search, sort, filters, **Ping** (a TCP probe of host:port from your PC, only when you press it; a "refused" answer still proves the machine is up, UDP game ports normally refuse TCP), compatibility badge, Join.
* **Host** tab: *Publish once* / *Publish and keep alive* / *Remove my listing*, each after a confirmation that lists what is sent and where. *Auto-publish* (Settings) lists you only while the game reports that it hosts.
* *Ask my lobby server* fills your public address from `GET /whoami` of **your own** lobby.

## 6. Settings (Play page, Settings tab)

Lobby URLs (up to 5), private room key, display name, auto-publish, heartbeat seconds (10 to 60), ping timeout (200 to 10000 ms), history size (0 to 100),
default port, mods left out of the set, reset to defaults. Stored in `data\play.json` (the room key too, in plain text: it is a shared lobby key, not a password for anything else). Recent servers, favourites and notes are stored there as well.

## 7. Safety

* The browser can only trigger the fixed join script; the address is validated (IPv4, IPv6 or host name characters; port 1 to 65535) and nothing else reaches the game. No Lua from the browser, ever.
* Join, ping and publish are rate limited. Ping and publish only run when you press a button (or auto-publish, which you must switch on and confirm).
* Text from invites, lobbies and the game's `mp.json` is size limited, cleaned and shown as plain text.
* The lobby server stores no usernames, no machine names and no mod source.

## 8b. What the real game does (measured on the development PC, two game windows, loopback only)

**Why it did not work before (root cause).** The engine picks its network driver for *listen* and for *connect* from one global flag. In this game the flag is always "use `OnlineSubsystemSteamWorks.SteamWorksNetDriver`" (it is set at start-up for every run that is not the editor).
That driver uses Steam's own sockets. A copy with the offline Steam layer has none, so hosting bound no port and a join answered "Error initializing network layer." Nothing was wrong with the ini files (`NetworkDevice=IpDrv.TcpNetDriver` is there and `IpDrv.upk` is present).
The loader's `forge.netdriver("ip")` clears the flag, and then the engine loads `IpDrv.TcpNetDriver` from `Engine.Engine.NetworkDevice`: ordinary UE3 UDP on the URL port (default 7777). `forgejoin.lua` does this at load (setting `netdriver`: `ip` default, `steam` restores the old behaviour). Details and disassembly notes: `research/multiplayer/NOTES.md`.

| Question | Answer |
|---|---|
| How to host with the game's own menu | Play Online > **Open** (not Ranked) > hero > Start! > **Private Match** > Yes. Tavern (`LobbyLevel_Normal`) loads, `NetMode` 2, **UDP 0.0.0.0:7777 is bound** (netstat). Go! (or the table in the Tavern) starts the mission, still NetMode 2. Needs real mouse clicks (the title screen's Press START ignores injected keys). |
| Host without the menu | `forgehost start [Map]` in the console = `PlayerController.ClientTravel("<Map>?listen")`, default `LobbyLevel_Normal`: hosted Tavern with your saved hero, UDP 7777, even straight after the title screen. |
| Which ports does the game bind while hosting | **UDP 7777 on 0.0.0.0, nothing else** (no TCP). The port closes when the host leaves. Forward UDP 7777. |
| What the joiner does | `forgejoin <ip>[:port]` (= `ClientTravel("ip:port", 0, false, nil)`): a client socket on a random UDP port, then it lands in the host's current level (`NetMode` 3). The console command `open ip:port` still does nothing (the game filters it). |
| Two game windows on one PC | Work (32-bit host, 64-bit client, same install, same save files). The hang at the splash that was seen before is the Direct3D 9 **device lost** state: the second window never got the foreground, the game retries `D3DERR_DEVICELOST` (0x88760868) in a sleep loop forever. Bring the new window to the front (click it or Alt+Tab to it) and it continues at once. No mutex, file lock or Steam layer is involved. |
| Leave and re-join | The client can leave (`ClientTravel("MenuLevel")`) and join again, also in the middle of a mission. When the host leaves, the client sees the game's dialog "Connection Lost". |
| Hosting repeatable | Four hostings in one session worked (the earlier "Game Creation Failed" happened with the Steam driver). Not a stress test. |
| Does the Steam driver switch break anything | Nothing that was noticed (menus, hero loading, missions and the multiplayer flow ran normally). Achievements, leaderboards and other Steam features were not checked, and nothing was tested with a real Steam client. |
| What replicates (seen) | Two players, two pawns on both sides, host-spawned enemies on the client, mission load for both, mod "host only" commands refused on the client and working on the host, `hostpanel` pushing mod settings to the client. **Not** replicated: the host's `CurrentGameDifficulty` change in the Tavern (`host diff 2` stayed 1 on the client). |
| The game's own lists | Custom Match / Network Multiplayer lists Steam sessions (a stale entry of your own Private Match shows up); it cannot join by address. Use `forgejoin`. |

Bugs this found in the mods (fixed): `ForgeNet.isLocalPawn` and the `hostpanel` roster compared object **paths**, but in a real game all players' pawns and controllers have the same path, so every pawn counted as "yours"; they now use object identity and the new `obj:id()`.

## 8. What is NOT tested

* A real network: everything above ran on loopback on one PC. Routers, NATs, the Windows firewall prompt, packet loss and latency were never exercised. More than two players. A 64-bit host with a 32-bit client (the tested pair was 32-bit host, 64-bit client).
* The real Steam client: with it the engine's default (`steam` driver) probably works as designed; this project only tested the offline Steam layer (`netdriver=ip`). Whether Steam features (achievements, leaderboards) behave differently with the driver switch is unknown.
* Playing a whole mission with two players, loot and experience sharing, the end-of-level screens, saving a hero from a client.
* Passwords (`?Password=`), the minimum join level and other host options of the mission table, the game's own join list (it lists Steam sessions).
* Easy connect over real networks: all tests are on loopback with a simulated NAT middlebox (plus one run with the real game on loopback, section 3b). Real routers, real STUN servers (the default list was not contacted), carrier-grade NAT and the relay with the game were not exercised.
* playit.gg and Radmin VPN: described from web searches only.
* Browsers other than the built-in one; the "Install missing mods" button against a real package set.
* `mp.json` needs `Bridge=1`; with `Bridge=0` the Host tab shows "no data from the game". The helper needs the loader of 2026-12-15 evening or newer (`forge.netdriver`, `obj:id()`); rebuild or copy `loader\prebuilt\dinput8*.dll`.

Offline tests: `node tests/lobby-tests.js <work dir outside the game>` (about 220 checks, loopback servers on free ports only) and `node tests/tunnel-tests.js [work dir]` (about 180 checks for Easy connect: frames, replay, STUN, simulated NATs, lobby signalling and relay, manual codes; loopback only, nothing leaves the PC).
