# Server architecture

How the tool server (`server/`) is organised, how a request travels through it, and the rules a change has to keep. This page is for people who change the server. The whole-project picture is on [the architecture page](architecture.md).

The server is plain Node.js (22 or newer), no npm packages, bound to `127.0.0.1` only. `node server/server.js` starts it; `Start Mod Tool.bat` and the executables do the same.

## Modules

| File | Job |
|---|---|
| `server/server.js` | entry point: configuration from environment variables, start-up, the request handler (routing order, error mapping), install / restore of the game package, shutdown |
| `server/httpkit.js` | HTTP plumbing: security headers, `HttpError`, JSON body reader, static file server (ETag, 304, gzip), request log |
| `server/routes-items.js` | the item editor API: `/api/items`, `/api/item`, `/api/mesh`, `/api/texture`, `/api/icon`, `/api/search`, `/api/export` (GET) and `/api/edit`, `/api/rules`, `/api/live`, `/api/revert`, `/api/import` (POST) |
| `server/catalog.js` | the item catalogue and the object / item views built from the unpacked package; created on first use |
| `server/localization.js` | game text files: names that override the package, writing edited names back, undo of our own change |
| `server/editstore.js` | the pending edits (`data/edits.json`): validation (`validPath`, `makeEdit`), hero colour cap, save |
| `server/upk.js`, `lzo.js`, `values.js` | the package reader / writer: LZO decompression, names / imports / exports, tagged properties, value decoding and encoding |
| `server/assets.js` | textures, icons, materials and meshes for the previews |
| `server/live.js` | live editing of the running game through the memory bridge |
| `server/save.js`, `savesync.js` | the save file (`DunDefHeroes.dun`) and keeping the 32 and 64-bit saves in step |
| `server/builds.js`, `mods.js`, `modpack.js` | one mods manager per build (32 / 64), `.forgemod` packages |
| `server/missions.js`, `rules.js` | custom campaign missions, game rules in the ini file |
| `server/safe.js` | crash-safe `write` / `copy` (temp file then rename), `readJson` that keeps a damaged file aside, `hash` |
| `server/ext/*.js` | extensions: one file per feature area (Workshop, Play, Dashboard, History, Settings, ...) |

Public functions and classes carry JSDoc (`@param`, `@returns`, `@typedef`); editors that read it (VS Code, for instance) show the types without any build step.

## A request, step by step

```text
 request
   |  (1) security headers are set on the response (every answer, including errors)
   |  (2) Host must be localhost:<port> or 127.0.0.1:<port>          else 403
   |  (3) method must be GET, HEAD or POST                           else 405 (Allow header)
   |  (4) POST: Content-Type application/json and, if present, an Origin that is ours   else 403
   |
   +-- GET / HEAD:  extensions' get(p, q, req) in file-name order  -> routes-items get() -> save, rules, mods,
   |                packs, sync, missions -> static file from web/ -> 404 page or 404 JSON
   +-- POST:        body read (max 5 MB; 413 / 400) -> routes-items post() -> save, sync, mods, packs, missions
                    -> extensions' post(p, body) -> install / restore -> 404 JSON
   any throw -> the central handler in server.js (see "Status codes")
```

Order matters only where two parts could answer the same path: extensions come first on GET so an extension can take over a route. A handler returns `undefined` or `null` for "not mine", anything else is the answer (an object is sent as JSON; `{ __raw: true, body, type }` sends a raw body).

### The extension contract

Every `server/ext/*.js` exports `(ctx) => ({ get?(p, q, req), post?(p, body) })`. `ctx` gives `game` (the game folder), `data` (the tool's data folder), `root`, `gameRunning()`, `builds`, `mods`, `packs`, `saves`, `pkg` and `port`. `ctx.pkg` is a stand-in that loads the game package the first time a property is touched, so an extension that only stores files never pays for it. A failing extension is logged and skipped; it never stops the server.

## Status codes

| Code | When |
|---|---|
| 200 | success (JSON, or a file) |
| 304 | static file unchanged (`If-None-Match` matched) |
| 400 | the request was understood and refused: bad input, a rule check failed, the game is running, a save changed. The body is `{ error, issues?, overridable? }` with a plain-language message. A `TypeError` / `RangeError` from the parsers (for example a made-up object number) is also answered with 400 and its stack goes to the console |
| 403 | wrong `Host`, wrong `Origin` on a POST, POST that is not JSON |
| 404 | unknown route, unknown file, unknown item / texture. Pages asked for by a browser (`Accept: text/html`) get `web/404.html` |
| 405 | a method other than GET, HEAD, POST |
| 413 | a request body over 5 MB (the connection is closed) |

Code that wants another status throws `new HttpError(status, message)` from `server/httpkit.js`; any thrown error with a numeric `status` between 400 and 599 is answered with it.

## Security headers

Sent on every response (`SECURITY_HEADERS` in `httpkit.js`):

| Header | Value | Why |
|---|---|---|
| `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` | no inline script, no `eval`, no remote content; clickjacking blocked |
| `X-Content-Type-Options` | `nosniff` | a file is only ever what its type says |
| `Referrer-Policy` | `no-referrer` | nothing leaks to a link target |
| `X-Frame-Options` | `DENY` | the same as `frame-ancestors` for older browsers |
| `Cross-Origin-Resource-Policy` | `same-origin` | other sites cannot embed our responses |
| `Permissions-Policy` | camera, microphone, geolocation, payment, usb off | the pages never need them |

The policy is deliberately **not** fully strict in one place: `style-src` keeps `'unsafe-inline'`, because the pages use a `<style>` block and `style=""` attributes. Styles cannot run code, and moving every style into `ui.css` would be a large change for a small gain. Scripts are strict: every page loads only `<script src="...">` files from the same origin and no page uses inline handlers (`onclick=` and the like). `tests/server-tests.js` checks all `web/*.html` for inline scripts, handlers and remote resources, so a change that adds one fails the test instead of silently breaking in the browser. If a page really needs an inline script, give it a hash in `CSP` rather than adding `'unsafe-inline'` to `script-src`.

## Static files

`web/` is served flat: only the file name of the URL counts (`/x/y/app.js` is `app.js`), separators and `..` are refused. A file is read once and kept in memory with its ETag; every request compares the file's modification time and size, so an edit shows up immediately. Answers carry `Cache-Control: no-cache` with an `ETag`, so browsers revalidate and get a 304 with no body. Text files over 1 KB are gzip-compressed once (level 6) when the browser sends `Accept-Encoding: gzip`, with `Vary: Accept-Encoding`. API answers are `Cache-Control: no-store`; textures are `max-age=3600`.

## Start-up, lazy loading and memory

The game package (`Startup_INT.upk`, 243 MB packed, 570 MB unpacked) takes about 1.3 seconds to decompress and another 0.3 seconds to catalogue. It is only needed by the item editor, the save editor's checks, the missions page and the balance extension, so the server **loads it on first use** (`game()` in `server.js`) and starts without it. The console prints `Unpacking game data...` and `Loaded N items in X s` when that happens. Start the server with `--preload` (or `DD_PRELOAD=1`) to load it right after start-up instead.

Measured on the development PC (Node 26, the real game files, `--timing`):

| | before | after |
|---|---|---|
| start to "Mod tool ready" | about 4.9 s | about 0.6 s (0.5 s of that is one `tasklist` call made by the Save backups extension) |
| decompress the package | 3.4 s | 1.3 s (`lzo.js` has no closures in the loop and copies short runs byte by byte; the output is byte-identical, SHA-1 checked) |
| first `/api/items` | included in start-up | 2.8 s once, then a few milliseconds |
| memory when only the mods / sync / history pages are used | about 890 MB | about 70 MB |

`--timing` (or `DD_TIMING=1`) prints a line per start-up phase, including every extension's load time.

## Options and environment

| Option | Meaning |
|---|---|
| `PORT` | listening port, default 8777 |
| `DD_GAME` | game folder (default: the parent of `ModTool/`); tests point this at a fake tree |
| `DD_DATA` | the tool's data folder (default `ModTool/data`) |
| `DD_LANG` | game language folder, default `INT` |
| `DD_IGNORE_RUNNING_GAME=1` | with `DD_GAME` set: do not look for a running game (tests) |
| `--open` | open the page in the browser after start |
| `--log-requests` or `DD_LOG_REQUESTS=1` | one log line per request: time, method, URL, status, milliseconds |
| `--timing` or `DD_TIMING=1` | start-up and loading times |
| `--preload` or `DD_PRELOAD=1` | load the game package right after start |

## Shutdown

`SIGINT` (Ctrl+C) and `SIGTERM` stop the listener, close idle connections, wait for a live write to the game that is in flight, and exit; after 3 seconds the process exits regardless. All files are written crash-safely (`safe.js`), so a hard kill never leaves a half-written file either. A port that is already taken prints a plain message and exits with status 1.

## Checks

* `node tools/lint.js` is the project linter (syntax of every JS file, banned patterns, a conservative unused / undefined check, whitespace, large files). Exit status 1 only for errors; see the header of the file for the rules.
* `node tools/check-all.js` runs lint, the workflow / link / docs / release checks and the test suites in one go (`--quick` for the ones that need no game files).
* `node tests/server-tests.js <work dir>` tests the HTTP layer on a fake game tree; `node tests/lint-tests.js <work dir>` tests the linter.

## Adding a route

1. A feature area of its own: add `server/ext/<area>.js` following the extension contract. Validate everything that comes from the request; throw an `Error` with a message a player can read for refusals (it becomes a 400), or `HttpError` for another status.
2. Something that belongs to the item editor: add it to `routes-items.js`, using `game()` for package data and the `store` for edits.
3. Keep writes crash-safe (`safe.write`), refuse while the game runs where a file the game rewrites is involved (`gameRunning()`), and add a test that does not need the game.
