# Background ticking (game keeps running when its window is not in front)

Status 2026-12-15. Offline work only (no game launched, no game file or Lua mod touched). Scratch: `D:\ddlimits\bg` (copies of both exes, disassembly, probes).
Every claim is labelled **VERIFIED** (disassembly of the 2020-02-02 `DunDefGame.exe`, 32 and 64-bit, an import table, a config file, or a probe program run on this PC) or **HYPOTHESIS**.

## 1. Bottom line

The "game only ticks in front" limit is **not** a Direct3D "device lost" problem of a normal windowed game. It is the game running in **exclusive fullscreen**:

* VERIFIED (config): the live settings are NOT the files in `UDKGame\Config`. The game reads and rewrites `C:\Users\<you>\Documents\Dungeon Defenders\Config\`. There `UDKEngine.ini [SystemSettings]` has `Fullscreen=True`, `ResX=1760`, `ResY=990`, `Borderless=False`, and `UDKCDTSettings.ini [UDKGame.CDTSettingsManager]` has `bBorderless=False`. (The install copy says `Fullscreen=false`, which is why earlier notes assumed windowed.) 32 and 64-bit builds share this one config folder.
* VERIFIED (live probe 20:57, game process 18952 started with `-nostartupmovies`): its window class `LaunchUnrealUWindowsClient` is a `WS_POPUP` of 1760x990, a hidden `D3DProxyWindow` exists, and `GetSystemMetrics` in another process reads 1760x990 (the display mode was switched). That is Direct3D 9 exclusive fullscreen. While it is foreground, **any other Direct3D 9 `CreateDevice` on this PC returns `D3DERR_DEVICELOST` (0x88760868)**: reproduced with my own probe `cdtest` (`hr=88760868 fgexe=DunDefGame.exe`) and with the same probe returning `hr=0` whenever the foreground was explorer, Claude, a windowed D3D9 test window, or a borderless 1920x1080 test window. A minimised game window was also seen (rect -32000,-32000, `WS_MINIMIZE`), the standard lost state of an exclusive fullscreen device.
* VERIFIED (probes `trans`, `d3dprobe`, `iatprobe`, `cdtest`): a plain **windowed** D3D9 device (same pp as the game: A8R8G8B8, DISCARD, IMMEDIATE, lockable backbuffer, behaviour flags 0x146) is created fine from a non-foreground window, and a device created in front keeps `Present == S_OK` and `TestCooperativeLevel == S_OK` after another process takes the foreground (600 frames, no change). So a windowed or borderless game is not device-lost in the background.

What is NOT established (important): whether a game that is ALREADY RUNNING in exclusive fullscreen and then loses the foreground stops calling `PostRender` (the loader's tick), or whether the earlier observation "bridge only answers in front" really came from the START-UP case (a game launched behind another window never gets its device, so no mods and no bridge until it is fronted; the Smoke Test and the two-window runs are exactly that case). From the disassembly the steady-state game thread does not block (3.1: the update routine returns early at the `GetFocus()==0` gate and draws are skipped by the paranoid guard), so PostRender may well keep running. This is a 5-minute measurement for the game worker (test plan T1) and decides how much of the rest is needed.

So the fix is to stop using exclusive fullscreen. The game already ships the option for it (CDT build): **borderless fullscreen** (`bBorderless=True`, `-borderless`, console `borderless`), documented in the ini itself: "Fullscreen runs as a borderless window at your desktop resolution instead of exclusive fullscreen. Alt tabbing is instant and the game keeps rendering in the background."

*Review (2026-12-15) [E], re-checked against the files and the 32/64-bit disassembly in `D:\ddlimits\bg`:* the live ini values and line numbers, the install `Fullscreen=false`, every address of 3.1 / 3.2 / 3.3 that was sampled (0xc59560, 0xc59671 GetFocus IAT load, 0xc597d3/0xc597df, 0xc59d41/0xc59d43, 0xc5c648/0xc5c64c/0xc5c676, 0xc5a3b0/0xc5a4a2, 0xc53890/0xc538f8/0xc53ad0/0xc53b40 reading global 0x10dabc8, 0xc654ec `cmp [0x117f7a8]`, 0x60ae50/75/8c, 0xc68ab9/0xc68ad8, 0xc6d11c reading 0x10d941c, 0xc62b91 reading 0x1199e0c, and the 64-bit 0x1409ff940, 0x140a002ca/d0, 0x140a035a9, 0x140a00bdb, 0x140a10975/98, GetCommandLineW slot 0x140e0c220 with its two call sites), the window styles 0x800A0000 (borderless, 0xc655dd) and 0x80080000 (exclusive, 0xc655ed), and the strings `OnLostFocusPause`, `ParanoidDeviceLostChecking`, `bBorderless`, `noborderless`, `Borderless fullscreen` (UTF-16 in the exe; none of `bAllowBackground*`, `GIsRunningBackground`, `MinimizedRendering` exist) are all correct. The probe programs and the ranking were not re-run; the behavioural claims stay as the document labels them (VERIFIED by probe / HYPOTHESIS).

## 2. Ranked candidate fixes

| rank | fix | cost | covers | status |
|---|---|---|---|---|
| 1 | (a) config: borderless (or windowed), keys below | one ini line or one switch | startup hang of 2nd window, device lost on focus loss, bridge/mod tick in background | code path VERIFIED, behaviour in game NOT verified (needs game) |
| 2 | (a2) loader appends `-borderless` to the command line (`forge.ini Background=1`) so no ini edit is needed per machine | ~40 lines in proxy.cpp (written + tested standalone, `proposed/cmdline_hook.inc`) | same as 1, works even if the user's ini says Fullscreen=True | standalone test passed 32+64; not in the game |
| 3 | (b) loader: force every D3D9 device windowed (hook Direct3DCreate9 -> CreateDevice/Reset) | `proposed/d3d9_force_windowed.inc` | fallback if 1/2 do not take | compiles 32+64; not run |
| 4 | (d) second tick source that does not depend on drawing (PlayerTick fallback) | proxy.cpp change by the game worker | minimised window, hosts that skip drawing | design only |
| - | (c) post `WM_ACTIVATE/WM_ACTIVATEAPP` | - | **does not work**, see 4.3 | VERIFIED reasoning |
| - | D3D9Ex (`Direct3DCreate9Ex`, no lost state) | - | **rejected**: managed pool is refused, see 4.4 | VERIFIED by probe |

### 2.1 Exact keys (rank 1)
Edit with the game CLOSED (the game rewrites both files on exit). Back up the folder first.

* `C:\Users\<you>\Documents\Dungeon Defenders\Config\UDKCDTSettings.ini`, section `[UDKGame.CDTSettingsManager]`: `bBorderless=True` (present in this build, line 537, the default file has it as well).
* Alternative: `UDKEngine.ini`, `[SystemSettings]`: `Fullscreen=False` (normal window with a title bar; resolution then follows `ResX/ResY`). `Borderless=False` at line 829 of the same section exists too but is NOT what the viewport code reads (see 3.3), do not rely on it.
* Alternative without files: command line `-borderless` (also `-WINDOWED`, `-noborderless`). Console command `borderless` toggles at run time ("Borderless fullscreen on/off", 32-bit 0x82f877).
* `bPauseOnLossOfFocus=FALSE` already exists in `[Engine.Engine]` (line 144), `[UDKEditor.UDKEditorEngine]` (1301, not used by the game) and `[UDKGame.DunDefEngine]` (1349) of the same ini (review: the first draft called line 1301 a DunDefEngine section): nothing to add. No `bAllowBackgroundRendering`-style key exists in this exe (strings searched, UTF-16 and ASCII: none; `bAllowForegroundRendering` is a map/compat option about foreground *shadows*, unrelated).

### 2.2 Other engine strings that were checked and are NOT relevant
`ParanoidDeviceLostChecking` (`[WinDrv.WindowsClient]`, `=1` in the live ini line 345; loaded at 32-bit 0x4d9388 into global 0x10dabc8, console toggle `PARANOIDDEVICELOSTCHECKING` at 0xc652b8). VERIFIED effect: in four RHI draw wrappers (0xc53890, 0xc538f8, 0xc53ad0, 0xc53b40) `if (flag && device->TestCooperativeLevel() != 0) skip the draw call` (this is the only `TestCooperativeLevel` use in the exe: device vtbl slot 3, `call [vtbl+0xc]`). So on a lost device draws are skipped silently, no errors; on a windowed device TestCooperativeLevel is S_OK (probe) and nothing changes. Leave it as is. Also seen and irrelevant: `OnLostFocusPause` (UI event name), `UseVsync`, `SETRES`. Nothing like `GIsRunningBackground`, `bBackgroundRender`, `MinimizedRendering` exists in the exe.

## 3. What the exe does (VERIFIED from disassembly unless marked)

Image bases: 32-bit 0x400000, 64-bit 0x140000000. `.text` VA = file RVA + base. Unique byte patterns (wildcards `??`) were checked to match exactly once per exe.

### 3.1 Device creation and loss (D3D9 RHI, "UpdateD3DDeviceFromViewports")
| item | 32-bit | 64-bit |
|---|---|---|
| function start | 0xc59560 | 0x1409ff940 |
| lost flag | RHI object `+0x20` | RHI object `+0x38` |
| GetFocus gate: `GetFocus()==0 -> return`, `IsIconic(focus) -> return`; only past this does it try to recover | 0xc59671..0xc5968a; pattern `8B 3D ?? ?? ?? ?? FF D7 85 C0 0F 84 ?? ?? ?? ?? 50 FF 15 ?? ?? ?? ?? 85 C0 0F 85 ?? ?? ?? ?? FF D7` | 0x1409ffa95..0x1409ffab3; pattern `FF 15 ?? ?? ?? ?? 48 85 C0 74 ?? 48 8B C8 FF 15 ?? ?? ?? ?? 85 C0 75 ?? FF 15` |
| `Reset` loop: `device->Reset(pp)` (vtbl slot 16), on failure `appSleep(1.0)` and again, FOREVER, on the game thread | call 0xc597d3, sleep 0xc597df; pattern `8B 41 40 FF D0 3B C3 7D ?? D9 E8 51 D9 1C 24 E8 ?? ?? ?? ?? 83 C4 04 EB` | call 0x1409ffc5e, sleep 0x1409ffc6b (1.0 at 0x140e18578); pattern `FF 90 80 00 00 00 85 C0 79 ?? 0F 28 C6 E8 ?? ?? ?? ?? EB` |
| `CreateDevice` loop (startup): `IDirect3D9::CreateDevice` (vtbl slot 16), if `== 0x88760868` `appSleep(0.5)` and again, forever | call 0xc59d41, cmp 0xc59d43; pattern `FF D0 3D 68 08 76 88 75 ?? D9 05 ?? ?? ?? ?? 51 D9 1C 24 E8` | call 0x140a002ca, cmp 0x140a002d0 (0.5 at 0x140e1a724); pattern `FF 90 80 00 00 00 3D 68 08 76 88 75 ?? 0F 28 C6 E8` |
| `Present` result: `DEVICELOST` or `E_FAIL` -> lost flag set | call 0xc5c648, cmp 0xc5c64c, set 0xc5c676 | cmp 0x140a035a9 |
| event query `GetData` result `DEVICELOST` -> lost flag set | function 0xc5a3b0, cmp 0xc5a4a2, set 0xc5a4ae | cmp 0x140a00bdb |
| wrapper `if (lost) Update()` | 0xc5c430 (vtable 0xfdb690 slot 11) | - |
| device-create flags / pp | behaviour flags `0x40|0x102`(=FPU_PRESERVE|DISABLE_DRIVER_MANAGEMENT|HW VP), `Windowed = (no fullscreen viewport)`, pp built at 0xc596e4..0xc59761 (Format 0x15, backbuffers 1, SwapEffect 1 windowed / 3 fullscreen, flags 1, interval IMMEDIATE or ONE) | same function |

Consequences:
* **Startup**: with the game not foreground and ANOTHER D3D9 app holding exclusive fullscreen, `CreateDevice` never succeeds and the main thread sleeps 0.5 s forever (this is the "second window hangs at the splash"; the pid-sampled loop in `research/multiplayer/NOTES.md` is exactly 0xa002ca..0xa002df).
* **Running**: for an exclusive device, losing the foreground makes `Present` return `DEVICELOST`; the lost flag is set; each frame the update routine bails at the `GetFocus()==0` gate (no hang, no reset). As soon as the window has focus it enters the Reset loop; if `Reset` keeps failing (e.g. another process still owns the display) the game thread sleeps 1 s per try. HYPOTHESIS: while the flag is set, drawing is effectively skipped, and the loader's per-frame tick never runs (see 3.4).

### 3.2 Window / activation / pause (not the cause, but checked)
* Main window proc: 32-bit 0xc69a50, 64-bit 0x140a11d80 -> viewport proc 0xc68390 -> `WindowsClient` queues the message (0xc642e0, 7-dword records at client+0x1cc) -> deferred processor 0xc68a00 runs it on the game thread.
* `WM_ACTIVATE` is handled in the deferred processor: inactive -> `GEngine->vtbl[0x148/4](1)`, active -> `(0)`; addresses 32-bit 0xc68a90 (call sites 0xc68ab9 active, 0xc68ad8 inactive; GEngine global 0x1185918), 64-bit 0x140a1094e (calls 0x140a10975 active, 0x140a10998 inactive, vtbl +0x290, GEngine global 0x14148de30). HYPOTHESIS (strong: the exe contains the name `OnLostFocusPause`, the argument is "became inactive"): that virtual is `UEngine::OnLostFocusPause`, which honours `bPauseOnLossOfFocus`. The ini value is FALSE, so no pause is expected. MODDING.md:724 says `WorldInfo.Pauser` was seen set when the window lost the foreground; NOT explained here, the test plan checks it. If it is real, NOP the two call sites (patterns in `proposed/PATCHES.md`).
* `WM_ACTIVATEAPP` only writes global 0x1199e0c, whose only reader is the low-level keyboard hook (0xc62b91): irrelevant.
* Main loop frame function 0xc72930 / 64-bit near 0x140a1bda7: computes "foreground process" (`GetWindowThreadProcessId(GetForegroundWindow()) == GetCurrentProcessId()`) and stores 1.0/0.0 in float 0x10d941c; the **only reader** is an audio source volume multiplier (0xc6d11c). So a background game is **silent** (wanted) and nothing else changes. The thread-priority change next to it is under `GIsEditor` and not executed in the game.
* `GetForegroundWindow` is also used for cursor clipping and focus tests (0xc62e60 `HasFocus`, 0xc62fd0, 0xc63520): they stop the game from grabbing the mouse while behind another window (good). Do NOT fake these (an earlier idea of IAT-faking GetFocus/GetForegroundWindow globally would steal the cursor and remove the guard in the Reset loop, making the game thread sleep in 1 s steps).

### 3.3 How borderless is decided
* Config load `FSystemSettings`-like routine at 32-bit 0x60ae50: `GetBool("UDKGame.CDTSettingsManager", "bBorderless") -> GSystemSettings(0x117f470)+0x338 (global 0x117f7a8)`, then `borderless = (ini || -borderless) && !-noborderless` (command-line tests at 0x60ae75 and 0x60ae8c).
* Viewport creation 0xc65440: `useBorderless = fullscreenRequested && !embedded && GIsEditor==0 && [0x117f7a8]` (cmp at 0xc654ec). With it set: window style `0x800A0000` (popup, no caption) sized to the monitor (`0xc62cb0` monitor rect), and the "real fullscreen" local (esp+0x20) is forced to 0, so the display-mode switch through the client (vtbl +0x1d0) is skipped. Without it: `0x80080000` popup + exclusive fullscreen. HYPOTHESIS: the D3D device is then created `Windowed=TRUE` (the RHI viewport is created with the same "real fullscreen" flag). Not traced end to end, hence the live checks in the test plan.
* `-WINDOWED` / `-FULLSCREEN` / `ResX=` / `ResY=` command-line parsing at 0x73a5fd..0x73a66d (writes GSystemSettings+0x32c/0x330/0x334).

### 3.4 Where the loader's tick comes from
`loader/proxy.cpp:281,303`: `tickFn = DunDefViewportClient.PostRender`; `Tick()` (mods per frame, bridge scan `RunBridge`, settings, Lua budget) runs only when that script function is called, i.e. **from the draw path on the game thread**. VERIFIED (source). So everything the loader does stops when the viewport is not being drawn, even if the world still ticks. That is why the symptom reads as "the whole game only runs in front". HYPOTHESIS (UE3 source memory, not checked in this exe): `FViewport::Draw` skips viewports of size 0, i.e. a **minimised** window also stops PostRender even when the device is windowed. The test plan measures it.

## 4. Candidates in detail

### 4.1 (a) ini / switch (rank 1)
Risk: resolution setting is ignored in borderless (window = desktop size); alt-tab behaviour changes; the user may prefer exclusive fullscreen for play, so make it opt-in for QA/hosting (separate profile or switch on the launch line, see rank 2). Both builds read the same ini folder, so changing the ini changes both; the command-line route is per launch.

### 4.2 (a2) loader appends the switch (rank 2)
`proposed/cmdline_hook.inc` (verified: dll+exe pair built for x86_64 and i686 with llvm-mingw, `GetCommandLineW` returned `... -nostartupmovies -borderless`, and did not duplicate `-Borderless` when already given). It patches the exe's KERNEL32!GetCommandLineW import slot (32-bit 0xe4f10c, 64-bit 0x140e0c220; the exe calls it twice: CRT 0xbc3a14 / 0x1409521f5 and engine init 0xc782af / 0x140a23350), because kernelbase keeps its own copy of the command line (editing the PEB would not be seen). Safe because it runs in `DllMain(DLL_PROCESS_ATTACH)` of the dinput8 proxy, before the exe's start-up code.
Recipe for the game worker (proxy.cpp is theirs): read `Background=1` (default 0) from forge.ini; in `DllMain` before `Start` thread: `#include "limits/proposed/cmdline_hook.inc"`-style copy, `if (bg) ForgeAppendCmdLine(L" -borderless");`, `Log("Background mode: -borderless appended")`. Edge: the launcher `.bat` files and the Smoke Test pass their own switches; the hook de-duplicates.

### 4.3 (c) fake activation messages: does not work
D3D9 exclusive fullscreen is decided by the runtime from the real foreground window and display ownership: `CreateDevice`/`Reset` fail with `DEVICELOST` whatever messages the game sees (probe `cdtest`, game in front). The engine itself only uses `WM_ACTIVATE` for the pause hook and `WM_ACTIVATEAPP` for a keyboard-hook flag (3.2). Posting them would also (HYPOTHESIS) un-mute and un-pause nothing useful. Rejected.

### 4.4 D3D9Ex rejected
Probe `exman` on this PC: `CreateDeviceEx` windowed OK in the background (no lost state), but `CreateTexture(D3DPOOL_MANAGED)` and `CreateVertexBuffer(MANAGED)` return `D3DERR_INVALIDCALL` (0x8876086c). UE3 uses managed resources; a shim would have to rewrite pools. Not worth it when windowed D3D9 already works.

### 4.5 (b) force windowed in the loader (rank 3)
`proposed/d3d9_force_windowed.inc`: IAT patch of `d3d9.dll!Direct3DCreate9` in the exe (32-bit slot 0xe4f8fc, 64-bit 0x140e0d120), patches `IDirect3D9::CreateDevice` and `IDirect3DDevice9::Reset` (vtable slot 16) to set `pp->Windowed=TRUE`. Compiles for both archs; not executed. Risks (HYPOTHESIS): engine still thinks fullscreen (cursor clip, window size popup but no desktop mode change, so a 1760x990 window on a 1920x1080 desktop), GPU time is spent rendering for a window nobody sees. Use only if 4.1/4.2 fail.

### 4.6 (d) servicing the bridge from a separate thread
Not possible for the real work: every bridge script and mod hook calls into UnrealScript/Lua state that is single threaded and owned by the game thread (`depth`, `callDeadline`, `Lua` are plain globals); calling `ProcessEvent` from another thread races the engine (GC, object tables). What a helper thread CAN do safely: (1) answer read-only questions from a snapshot the game thread refreshes (so a dashboard shows "game not ticking"), (2) a watchdog: if the frame counter has not moved for N seconds and a DEVICELOST site was entered (set a flag from a tiny detour on the Reset/CreateDevice loops, or sample the main thread PC like `research/multiplayer/scripts/stk.cpp`), log it and optionally `ShowWindow(SW_SHOWNOACTIVATE)` / `SetForegroundWindow` as the old workaround. It cannot make a blocked game thread run.
Better alternative (rank 4): a **second tick source** that does not depend on drawing. `ResolveHooks` already maps script functions by name; add `PlayerController.PlayerTick` (or `GameInfo.Tick`/`Actor.Tick` of the game info) and run `Tick()` from it only when no PostRender was seen for >250 ms (keep a timestamp). Mods that draw on a Canvas must be skipped in that mode. This also helps dedicated/host use without a window, and a minimised window. Needs the game to see which function exists (list via the Lua reflection) - NOT checked here.

## 5. Risks of the recommended fix
* Borderless fullscreen: fine for Alt-Tab, but the game then renders at full speed behind other windows (GPU/CPU time of two game windows; `UseVsync=True` in the user ini caps each at the monitor refresh).
* Audio is muted when not foreground (0x10d941c, 3.2): wanted, but note for tests that listen.
* Cursor: a borderless window at 0,0 over the whole monitor hides the taskbar only while in front; clicks by `mousepid.sh` use window coordinates, which now equal desktop coordinates.
* Minimised windows (HYPOTHESIS): PostRender may stop. QA scripts must keep the window un-minimised (behind others is fine).
* Both builds share the same ini folder; borderless via ini affects both, via switch only the launched one.
* `Fullscreen=True` + two borderless games on one monitor: the foreground one covers the other; this is fine for the loader but the screenshot tool must capture by window (GPU-safe), not by screen.

## 6. Offline probes (sources in `proposed/probes/`, built with llvm-mingw, run on this PC)
| probe | question | result |
|---|---|---|
| `d3dprobe` (first run) | windowed CreateDevice from a non-foreground window | `DEVICELOST` 20/20 (at that time the game was exclusive fullscreen in front); later runs `hr=0` |
| `cdtest` | same, prints who is foreground | `hr=88760868 fgexe=DunDefGame.exe` while the game (exclusive) is in front; `hr=0` for explorer, claude, brave, a windowed holder, a 1920x1080 borderless holder |
| `trans` | windowed device created in front, then foreground goes to another process | no loss: present/test stay 0 for 574 frames |
| `iatprobe` | would patching d3d9.dll's own USER32 imports help | not needed (CreateDevice succeeded without patch once the game stopped being exclusive); the failure is not a GetForegroundWindow check inside d3d9 |
| `exman` | D3D9Ex managed pool | managed texture/VB `0x8876086c` |
| `mintest` | windowed: covered / minimised behaviour | NOT RUN (the game held exclusive fullscreen the whole session; a poller kept trying) |
| `wlist` / `winfo` | window class/style/rect of DunDefGame | popup 1760x990, D3DProxyWindow, desktop 1760x990 |

## 7. Not verified (needs the game)
Everything in "HYPOTHESIS" above, plus: that `bBorderless=True` really yields a windowed D3D9 device in this exe; that PostRender keeps running when the window is behind another one; minimised behaviour; `WorldInfo.Pauser` in the background; 32-bit vs 64-bit differences in the borderless path (only the 32-bit 0xc65440 routine was read; the 64-bit one has the same string/flag references but was not traced). See `background-tick-test-plan.md`.

## 8. Measured in the game (2026-12-15, game worker)
Counter = a `forge.every(0.001, ...)` timer (fires once per tick from PostRender) read through the bridge; both builds, same PC, same user config.

* **T1 (exclusive fullscreen, as shipped: `Fullscreen=True`, `bBorderless=False`, D3DProxyWindow present, desktop switched to 1760x990):** case A. With another window in front the game window is minimised by Windows (rect -32000), and the loader still ticks at ~60/s (64-bit: 4594 -> 5196 in 10 s) and the bridge answers (0.2-0.9 s, same as in front). Longest tick gap 0.5-1 s at the moment focus changes. So the steady state is NOT stalled; the section 1 hypothesis "PostRender stops" is refuted for focus loss and for a minimised window.
* **Two exclusive games:** starting the 32-bit game while the 64-bit one was running (in front) worked: the new window took the foreground itself (launched from an interactive shell) and the 64-bit one was minimised, both kept ticking (~60/s each). The start-up hang only happens when a new window cannot get the foreground (not reproduced here, it needs the foreground lock to refuse it).
* **`-borderless` command line: does NOT work** in either build (process command line verified `-nostartupmovies -borderless`, window still `D3DProxyWindow` + 1760x990). The engine reads the setting before the command line is available, so `proposed/cmdline_hook.inc` is useless and was not applied. Only the ini key works.
* **`bBorderless=True` in `UDKCDTSettings.ini`:** works in 32 and 64-bit: no D3DProxyWindow, popup style 0x940a0000, rect = whole desktop (1920x1080, no display mode switch), `cdtest` returns `hr=0` while the game is in front (a second D3D9 device can be created), game visible (not minimised) behind another window, rendering correct after being fronted again (screenshots of both, title screen), ~60 ticks/s each for 97 s with both behind a third window (max tick gap 0.29 s), CPU ~85-95 % of one core per game in every position (same as in front), no log errors.
* **Implemented:** `forge.ini [Forge] Background=1` (default 0). In `DllMain` the loader changes the single line `bBorderless=False` to `True` in `Documents\Dungeon Defenders\Config\UDKCDTSettings.ini` (temp file + replace, nothing else touched) and writes `Config\forge.borderless.orig`; a later start with `Background=0` puts the line back and deletes the marker (restore verified byte for byte, md5 identical to the original ini). Log lines `Background=1: ...` / `Background=0: ...`. Because the ini is shared, both builds become borderless together.
* Not verified: the real foreground-refused start-up hang with `Background=0` vs `1`; hosting/client multiplayer in the background (T4); `WorldInfo.Pauser` behind (T5); minimised borderless (T6); mouse/Esc/Alt-Tab regression (T7); d3d9 force-windowed (not needed).
