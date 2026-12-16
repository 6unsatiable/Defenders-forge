# Security model

This page is for people who want to know what Defender's Forge protects against, how, and where that is tested. The short policy and the way to report a problem are in [SECURITY.md](https://github.com/6unsatiable/Defenders-forge/blob/main/SECURITY.md).

## What is being protected

Defender's Forge is a local tool. A Node.js server (no npm packages) edits your own game folder and its own `data` folder, and a loader DLL runs Lua mods inside your own game. What an attacker would want from it: to run code on your PC, to overwrite or delete your game, saves or other files, to read your files, or to use your PC to attack other machines.

## Trust boundaries

| Boundary | Trusted? | Notes |
|---|---|---|
| You, in the browser tab of the tool | yes | Everything the page can do, you asked for. |
| Other programs running as you | **out of scope** | They can already edit the same files and the loader DLL directly. |
| Other web pages open in your browser | **no** | The main local threat (see DNS rebinding and CSRF). |
| Other computers on your network | **no** | The server listens on `127.0.0.1` only. |
| A `.forgemod` package from someone else | **no** | Parsed defensively, then installed only after you accept its risks. |
| A Lua mod from someone else | **no, but it is code** | It runs in the loader sandbox. Installing a mod you do not trust is your decision. |
| A lobby server, invite code, tunnel peer | **no** | Parsed as untrusted data; the tool only connects when you press a button. |
| The files you download or build the tool from | needs checking | See supply chain below. |

## Threats and defences

Each defence names the test that fails if it is removed. Run them with `node tests/security-tests.js <work dir outside the game>` and `node tests/fuzz-tests.js <work dir outside the game>` (both build their own fake game tree and never touch the real game).

### 1. Network exposure
- The server binds `127.0.0.1` only. Nothing else listens (the Easy connect tunnel uses outbound UDP while it is on). Test: *source rules* in `security-tests.js`.

### 2. DNS rebinding (a web page makes your browser talk to the tool under another name)
- Every request must carry `Host: localhost:<port>` or `127.0.0.1:<port>`; anything else (a rebound `evil.example`, no Host, a different port, a user-info trick) gets `403` before any route is looked at, static files and 404s included. Test: *DNS rebinding* (every route, nine hostile Host values, GET and POST).

### 3. Cross-site request forgery (a web page posts to `http://localhost:8777`)
- POST needs `Content-Type: application/json`. A cross-site HTML form or a "simple" fetch cannot send that without a CORS preflight, and the tool never answers a preflight. Wrong or missing type: `403` on every route.
- A POST with an `Origin` header that is not the tool's own origin is `403` (other sites, `null`, look-alike hosts, `https://localhost`).
- Only GET, HEAD and POST exist; PUT, DELETE, PATCH, OPTIONS and TRACE are refused (`405`).
- No `Access-Control-*` header is ever sent, so a foreign page cannot read any response either. GET routes never change the game folder.
- Test: *CSRF*, *no CORS headers*.

### 4. Framing, sniffing, leaking
- Every response carries `Content-Security-Policy` (scripts from `'self'` only, `frame-ancestors 'none'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-origin` and `no-store` for API answers, so the page cannot be framed for clickjacking. Test: *hardening headers*.

### 5. Path traversal, device names, streams
- Static files come only from the flat `web/` folder (the request path is decoded, reduced to a file name, and a name containing a separator or NUL is refused). Test: *static file paths*.
- Mod, package, level, wave, project, preset, snapshot and report names use allow-list patterns (letters, digits, `-`, `_`, bounded length). The mod routes also refuse Windows device names (`CON`, `NUL`, `COM1`...), and trailing dots, spaces, `:` (NTFS streams) and NUL never match. Every write goes through `inside(dir, file)` checks and atomic write-then-rename. Mod files that are links are not followed. A removed mod is moved to `mods-removed`, never erased. Test: *file names on the mod routes* (60 hostile names x 5 routes), the fuzz run (path-like values in every field of every route, canary files beside the game folder).

### 6. Oversized or slow input
- Request bodies are capped at 5 MB (`413`), before they are parsed. Mods are capped at 200 KB, packages at 3 MB with at most 200 mods (201 entries), 200 KB per file and 2 MB unpacked (inflation is bounded while it happens, so a bomb with a lying header is stopped). Stalled and half-sent requests do not block other requests. Test: *request size limits*, *hostile packages*.

### 7. Malicious packages (`.forgemod`)
- Only `mod.json` and `mods/<safe name>.lua` are allowed; the manifest is validated field by field; sizes, CRCs, encryption flags, compression methods and offsets in the zip are checked; a package listing a mod it does not contain (or the reverse) is refused. Installing a package whose mods use `os.execute` and friends needs an explicit `acceptRisk`. Package ids are looked up in a prototype-free registry. Test: *hostile .forgemod packages* (40 crafted zips, each through inspect and install).

### 8. Malicious mods
- The loader's Lua sandbox has no `io`, `os.execute`, `package`/`require` of outside code, or arbitrary file access (only settings, saved data and a few narrow `forge.fs` areas), a time budget per hook, and a safe mode after a crash on start. The installer flags risky calls before you accept. **A mod is still code that runs in your game.** The sandbox itself lives in the loader (C++, `loader/`) and is **not** exercised by the Node tests; the installer-side risk list is tested by `mods-tests.js`, `pack-tests.js` and `security-tests.js`.

### 9. Shell and process execution
- No server code builds a shell command from request data. `child_process` is used by five files only, each with fixed commands: `tasklist`/`ps` (is the game running), the tool's own page-open command, `node` for the asset and level builders (argument arrays, validated names, no `shell: true`) and the PowerShell memory helper for Live editing. `eval`, `new Function` and `vm` are not used. Test: *no shell execution* (injection markers in every field of every route; the test fails if a file appears or a process starts) and *source rules*.

### 10. Writes while the game runs
- Anything that changes game files or saves (`install`, `restore`, save editing and sync, level and wave deploy, language files, loader switches, save restore, crash and replay deletion...) answers "Close Dungeon Defenders first" while the game runs. Mod files and `forge.ini` may be edited while it runs on purpose (the loader reloads them). Test: *game running* (34 routes by name, plus every route with every body: nothing outside `ForgeMods` may change). The tests simulate a running game with `DD_FAKE_RUNNING=1`.

### 11. Malicious lobby servers, invite codes and tunnel peers
- The tool makes no request on its own. Lobby lists, publishing, pings, the update check and the tunnel need a button press and a configured address. Invite codes are checksummed and length-limited; lobby answers are size-limited and validated; the tunnel authenticates and rate-limits frames (bad frames, replays, oversize and floods are counted and dropped). Pings are rate-limited. Tests: `lobby-tests.js`, `tunnel-tests.js`, `forgenet-tests.js`, the fuzz run (decode and join with hostile values; every outbound attempt is blocked and logged by a guard).
- The tunnel opens one UDP socket while it is switched on (ephemeral port, all interfaces, so the peer can reach it); hostile packets are parsed inside a try block and counted, never trusted. This socket is the one network-facing surface that is not loopback-only and is reviewed in `tunnel-tests.js`, not fuzzed over the network.

### 12. Lua console and live editing
- The Lua console (Dev tools) is off by default, needs an explicit "I understand" switch each session and only talks to the loader's bridge files. Live editing attaches to the running game's memory and is never started by the tests. These are powerful by design; they are protected from web pages by 2 and 3, not from you.

## Fuzzing

`tests/fuzz-tests.js` starts the real server on a copy of the tool and a fake game tree, then sends hostile values to every route of `scripts/audit-routes.js` (about 225 including probes): path traversal (plain, encoded, backslash, UNC, device, stream), CRLF injection, NUL, lone surrogates, huge strings, nested and giant JSON, arrays and objects where strings are expected, `__proto__` and `constructor` keys, numbers outside any range, and malformed JSON, plus hostile query strings. Pass means: no hang, no dropped server, no `5xx`, errors are `{error}` with a `4xx`, no stack trace, nothing changed outside the sandbox folders, no outbound connection or unexpected process, no prototype pollution. A `--require` guard in the scratch server blocks every non-loopback connection, DNS lookup, UDP send and unexpected child process, so the run cannot reach the network.

`node scripts/audit-routes.js --runtime <work dir>` prints the route table (method, read / write / dangerous, source file); `--markdown` and `--json` are available.

## Known limits (accepted, documented)

- State pages show absolute folder paths of your PC to the page on `localhost` (needed to show you where files are). They are scrubbed from bug-report bundles.
- Mods and `forge.ini` can be changed while the game runs. Anything that can run a request as you (another local program) can too; see out of scope.
- A local page is trusted. If you run an HTML file from an untrusted source **in the same browser profile on the same port as the tool** it is still cross-origin and cannot read or post; but a browser extension with access to `localhost` can.
- `application/json; ...` is matched by prefix, so `application/jsonx` also passes the type check. The Origin and Host checks still apply.
- The loader is a DLL proxy (`dinput8.dll`) in the game folder; see below.

## Supply chain

- **No runtime dependencies.** The server, tests and scripts use Node's standard library only; there is no `npm install` step and no lockfile to poison. `tests/security-tests.js` fails if a `package.json` lists dependencies.
- **Pin your tools.** The CI workflow pins its actions by version tag; consider pinning by commit hash in a fork. Releases are built by `scripts/make-release.js`, which prints a SHA-256 for each file.
- **Verify what you download.** Compare the SHA-256 of the release zip and `dinput8.dll` with the values published on the release page (`certutil -hashfile <file> SHA256` or `Get-FileHash`). Download only from the repository's Releases page.
- **The DLL proxy.** `dinput8.dll` is loaded by the game at start because of its name. That is how the loader works, and it is also exactly what malware does. Consequences: only ever put a `dinput8.dll` there that you built from `loader/proxy.cpp` yourself or checked against the published hash; the DLL is **unsigned** (a code-signing certificate costs money and this is a hobby project), so Windows SmartScreen and some antivirus programs may warn; if your antivirus quarantines it, do not add a blanket exclusion for your Downloads folder, check the hash first. To undo it, delete `dinput8.dll` from `Binaries\Win32` (or `Win64`); the game runs unmodified without it.
- **Anti-cheat and online play.** The loader is for offline and private games. Do not use it where a service forbids modification.
- **Packages and mods from others.** Treat a `.forgemod` like any download: read the mod, check the risk list the installer shows, prefer packages from people you know.
- **Building yourself.** `Build Executables.bat` and the loader build use only the toolchain installed on your machine; review `build-exe/` and `loader/` before you run them.

## Out of scope

Attackers who already run code as you or control your game folder; cheating or desync in online play; bypassing the game's copy protection or launcher (never accepted); vulnerabilities in the game itself, Windows or your browser.

## Reporting

See [SECURITY.md](https://github.com/6unsatiable/Defenders-forge/blob/main/SECURITY.md): use a private GitHub security advisory, not a public issue.
