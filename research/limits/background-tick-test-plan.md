# Test plan: background ticking (for the game worker)

Read `background-tick.md` first. Everything here needs the game. Goal: decide quickly (T1, T2) whether the borderless switch gives a game that ticks, serves the bridge and keeps hosting while another window is in front, then check regressions.

## 0. Setup (10 min)
1. Back up `C:\Users\<you>\Documents\Dungeon Defenders\Config\` (the LIVE ini folder, shared by the 32 and 64-bit builds) and both `Binaries\Win32\ForgeMods`, `Binaries\Win64\ForgeMods` (forge.ini, settings.ini).
2. Build the helper probes once (llvm-mingw, sources in `research/limits/proposed/probes/`):
   `x86_64-w64-mingw32-clang++ -O1 -static -o cdtest.exe cdtest.cpp -ld3d9 -luser32` (same for `wlist.cpp`, `mintest.cpp`, `setfg.cpp`; all need `-luser32`, the d3d ones `-ld3d9`). Put the exes in the scratchpad, not in the game folder.
   * `wlist.exe DunDefGame` : class/style/rect/foreground of every window of the game, last line prints the DESKTOP size (a changed desktop size = exclusive fullscreen display-mode switch).
   * `cdtest.exe` : one windowed `CreateDevice` from a non-foreground window + who is foreground. `hr=00000000` = a second game could start now, `hr=88760868` = something holds exclusive fullscreen in front.
   * `setfg.exe "<window title part>"` : puts a window in front (use it to push the game to the back without minimising it, e.g. `setfg.exe Claude`).
3. Bridge probe used below (any existing one works; example for a Lua request): current game time + a frame counter that the game thread increments in `Tick`. If no frame counter exists, use `WorldInfo.TimeSeconds` and the loader's per-frame callback count (`forge.stats` / the dashboard's frame number). The check is "number goes up while the window is behind".

## T1. BASELINE with the current config (exclusive fullscreen): is the steady state really stalled? (5 min)
Config as found (`Fullscreen=True`, no borderless). Start ONE build (say 64-bit), reach the main menu or a map, bridge on.
1. Record: `wlist.exe DunDefGame` -> expect class `D3DProxyWindow` present, style popup, desktop 1760x990.
2. Foreground: read frame counter / TimeSeconds twice, 5 s apart: it moves (reference rate).
3. Push the game behind (`setfg.exe Claude`, do not minimise): read twice 5 s apart, then ask the bridge a trivial request and time the answer.
4. Result matrix: (A) counter moves and bridge answers = the steady state already works, the old note was the START-UP case only; then only the start-up part (T3) matters. (B) counter frozen / no answer = the stall is real in steady state; go on.
5. In case B, find where the game thread is: `stk.cpp` from `research/multiplayer/scripts` (thread stack sampler) against the game pid, 3 samples. Expected for "not drawing": the main thread in `GetMessage/PeekMessage` or the render fence wait; if it shows the Reset/CreateDevice loop (RVA 0xa002ca..0xa002df for 64-bit, 0xc59d3x for 32-bit, or the Reset loop 0x1409ffc5e / 0xc597d3) note it.
6. Minimised variant: minimise, repeat 3. (Expected HYPOTHESIS: PostRender stops while minimised.)

## T2. FIX 1: borderless (15 min). Game CLOSED, then:
1. Edit `UDKCDTSettings.ini` -> `bBorderless=True` (OR launch with `-borderless`). Do not touch other keys.
2. Start the game. Verify:
   * `wlist.exe DunDefGame`: NO `D3DProxyWindow`; main window `class=LaunchUnrealUWindowsClient`, popup style that has the bits `0x000A0000` set (WS_SYSMENU|WS_MINIMIZEBOX; the code writes `0x800A0000` at `0xc655dd`, exclusive fullscreen writes `0x80080000` at `0xc655ed`; `wlist` also shows WS_VISIBLE etc., so compare bit 0x20000 (MINIMIZEBOX): set = borderless, clear = exclusive; this replaces the draft's wording "low 16 bits", which was wrong because they are zero in both), rect = whole monitor; the DESKTOP size line stays 1920x1080 (not 1760x990). If the desktop still switches, the flag was not taken: check the file really is the Documents one and that the game was closed when editing (it rewrites the files on exit).
   * `cdtest.exe` while the game is in front: `hr=00000000` (the decisive check that exclusive mode is gone).
3. Repeat T1 steps 2-3 (foreground vs behind): frame counter must keep moving at about the same rate, bridge must answer while another window (Claude, browser) is in front. Record fps behind vs in front (vsync is on in the ini: expect ~monitor refresh both).
4. Pass criteria: counter rate behind >= 90 % of the front rate for 60 s, bridge answers every request within 1 s, no log lines about device lost.
5. Fail: record `wlist` output and the log; try `Fullscreen=False` in `UDKEngine.ini [SystemSettings]` (windowed with title bar) and repeat; if that works but borderless does not, the borderless path creates a fullscreen device (then rank 3, `proposed/d3d9_force_windowed.inc`).

## T3. TWO GAMES AT ONCE (the real goal) (15 min)
1. Config as T2 (borderless). Start the 32-bit game, reach the menu. Start the 64-bit game WITHOUT fronting it (launch it from a script while the 32-bit window stays in front).
2. Expected: the 64-bit game reaches the menu by itself within normal load time (previously: hung at the splash forever). Log of the 64-bit game must show mods loaded without any `setfg`/`frontpid.sh`. `cdtest.exe` = `hr=0` the whole time.
3. Alternate fronting each window and keep issuing bridge requests to BOTH builds (different bridge dirs): both must answer at all times. Measure latency.
4. Run a 32-bit worker and a 64-bit worker in parallel on the usual test scripts for 10 min (this is what the lead wants): any hang, no-answer or slow frame (>1 s) is a failure; record.

## T4. HOST IN THE BACKGROUND (20 min)
Host with the 32-bit build (`forgehost start`, see docs/multiplayer.md), join with the 64-bit client (`ForgeJoin.join("127.0.0.1", 7777)`), start a mission (`Maps.run("DD_Lev_02 easy")`), push the HOST behind another window. For 2 minutes: host `WorldInfo.TimeSeconds` advances, host's `NetMode` stays 2, the client keeps 1 pawn/controller per player and receives replicated updates (enemy count changes), UDP 7777 stays bound (`netstat -ano`). Then push the CLIENT behind instead. Then both behind (use `setfg.exe` on another app): repeat.

## T5. Pause on losing focus (5 min)
In a running mission (not the menu), while the window is behind another one: read `Engine.WorldInfo.Pauser` (expected nil), `TimeSeconds` increasing, an enemy moving. MODDING.md:724 claims `Pauser` is set when the window loses the foreground; if it is set here even with borderless, apply P4 in `proposed/PATCHES.md` (NOP the inactive call at 32-bit 0xc68ad8 / 64-bit 0x140a10998) as an opt-in loader patch and re-run.

## T6. Minimised / hidden window (5 min)
Minimise the game window and repeat T1 step 3 in a mission with a host. Record whether the frame counter moves. If it stops: that is the case the second tick source (P5) would fix; report, do not hack around it. Keep QA windows un-minimised until decided.

## T7. Regression of borderless (15 min)
Menus and mouse (including `mousepid.sh` real clicks by pid: coordinates are now desktop = window), Esc pause menu, Alt-Tab in/out (the game must not freeze, mouse must be released when behind: use `GetClipCursor` with a tiny program or just try to click another app), screenshot tool (capture by window), console (`F1`), `borderless` console command toggling live (`Borderless fullscreen on/off` appears in the console), `setres`, saving a hero, loading a map. Sound: expected silence while not foreground (0x10d941c multiplier) and back when fronted.

## T8. If T2 passed: wire it in (loader worker's choice)
Apply P2 (`forge.ini Background=1` appends `-borderless`); rerun T2-T4 WITHOUT editing the ini (ini stays `bBorderless=False`, command line gets the switch: verify with `wlist`). Add a one-line note to MODDING.md/docs (the worker owns docs) and update the "only answers in the foreground" limit lines in README/INSTALL/PROJECT_STATUS once T3 passed.

## Rollback
Restore the backed-up Config folder (or set `bBorderless=False`, remove the switch). The loader patch P2 is behind `Background=1` (default 0) so removing the line restores today's behaviour.

## What to report back
T1 matrix result (A or B), T2 pass/fail with `wlist` text, T3 pass/fail with the 64-bit start time, T4 numbers, T5 Pauser value, T6 moving/not, plus any `wlist`/`cdtest` outputs and log lines.
