# Host a game with a friend

This is the shortest honest path to playing together with Defender's Forge on a copy of the game that does not use the Steam friends list. Players connect by **address** (an IP and a port); the tool's **Play** page turns that into invite codes and a one-click join. Read the [status box](#what-has-and-has-not-been-tested) once before you start.

## Before you start

Both of you need:

* the game, the tool and the loader installed ([Install](install.md)). Use the loader from `loader\prebuilt` dated 2026-12-15 evening or newer: older ones cannot switch the game to its network driver;
* the same game build, and the **same mods** switched on. Differences in mods are the most common reason a join fails or desyncs. The Play page checks this for you (step 5);
* the `forgejoin` mod switched on (it is part of the starter package). It sets the game to its normal UDP driver, so the game listens on **UDP port 7777** when hosting.

> **Warning.** Mods change your local game. Playing online with modded files can desync, and other people may not want them. Agree on the mods with your friend first.

## 1. Host: start a game

Start the game with **Play with Live Editing.bat** (or the 64-bit batch file). Either:

* **through the game's menu:** Play Online, **Open** (not Ranked), pick your hero, Start!, **Private Match**, Yes. You land in the Tavern, which is now a hosted game; or
* **with a console command:** on the main menu press **F1** and type `forgehost start`. That opens the same hosted Tavern without the menu clicks.

Pick the mission in the Tavern as you normally would.

## 2. Host: make yourself reachable

Choose one of these. The first needs nothing from your router.

| Way | When to use it |
|---|---|
| **Easy connect** | Friends over the internet and you do not want to touch your router. See step 4. |
| **A VPN overlay** (ZeroTier, Radmin VPN or Tailscale, which you install yourself) | Everybody installs the same one and uses the private address it gives you. No port forwarding. |
| **Same network (LAN)** | Use your local address (for example `192.168.1.20`). Allow the game through the Windows firewall when it asks. |
| **Port forwarding** | In your router forward **UDP** 7777 to your PC. TCP is not needed. Many providers share one address between customers (carrier-grade NAT), and then forwarding cannot work. |

## 3. Host: make an invite code

Open the **Play** page, **Host** tab. Type your address (or pick a local one from the list for LAN and VPN), keep the port at 7777, and press **Make invite code**. Send the code `DDJ1-...` to your friend in any chat. It contains the address, port, game build and a hash of your mods (and, if you leave the box ticked, the list of mod names). It never contains a password or your files.

## 4. Optional: Easy connect

Easy connect is a tunnel between two copies of the tool, with no port forwarding and no account. It is **off** until you enable it in Play page, Settings, Easy connect; that page shows what it sends first (one STUN request to the servers in the list, which sees your public address and port, and your friend sees your address).

1. Host tab, **Easy connect** card, **Start Easy connect**. The card says whether a direct connection is likely.
2. **Copy invite code** and send it. It now includes the tunnel key.
3. Without a lobby server the friend sends you a short reply code (`DDR1-...`); paste it and press **Accept**.

It may fail when both routers are strict; the card says so and the other ways still work.

## 5. Friend: check, then join

1. **Play** page, **Join** tab: paste the invite code and press **Check**.
2. Read the verdict. *Compatible* means same game build and mods. *Might work* means extra mods or another build. *Not compatible* names the missing or different mods. **Install missing mods** looks through your Workshop packages (it never downloads anything); otherwise ask the host for the `.forgemod` file.
3. Press **Join** (or **Join with Easy connect**). With the game running, the tool sends one fixed script that makes the game travel to the host's address. If it cannot, it shows the command to type instead: open the console (F1) and type `forgejoin 203.0.113.5:7777` with the host's address. The game's own `open` command does nothing in this game.

You arrive in the host's Tavern as a client. The host picks and starts the mission.

## 6. While you play

* Commands that change the whole game (`spawn`, `drop`, `map`, `chaos`, `boss` and similar) work only for the host; on a client they are refused with a line in the log.
* God mode and similar mods protect only your own hero.
* To leave, quit to the menu. When the host leaves, the others see the game's "Connection Lost" dialog.

## If it does not work

| Symptom | Try this |
|---|---|
| "Error initializing network layer." | The game is still on the Steam driver. Make sure `forgejoin` is on and the loader is the new one; type `forgehost` in the console: it prints the net driver (`ip` is what you want). |
| The second game window hangs on the splash screen | Both on one PC: click the new window or Alt+Tab to it. A background window waits for the foreground (Direct3D "device lost"). |
| The friend cannot reach you | Check the address, that UDP 7777 is forwarded and allowed in the firewall, or switch to Easy connect or a VPN overlay. |
| *Not compatible* | Match the mod lists. Switch the extra mods off, or install the host's package. |
| The Host tab says "no data from the game" | Set `Bridge=1` in `forge.ini` (see [Install](install.md)). |

More detail on every step, the invite code format and the lobby list: [Multiplayer and Easy connect](multiplayer.md).

## What has and has not been tested

Hosting and joining work on the development PC with **two real game windows over loopback** (32-bit host, 64-bit client), also through the Easy connect tunnel. **Not tested:** a real network between two computers (routers, NAT, firewalls, latency), more than two players, the real Steam client, playing a whole mission together, and passwords. If you try it, a report with `forge.log` from both sides helps a lot.
