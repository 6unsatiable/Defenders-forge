# Editor UI QA (2026-12-15)

Offline QA of every editor page, run against the real server (`node server/server.js`) on a scratch copy of the game layout
(`DD_GAME`, `DD_DATA` outside the game folder, `DD_IGNORE_RUNNING_GAME=1`) and driven in the built-in browser. The game was not started and
the real game folder was only read. The same checks were repeated on the rebuilt `.exe`.

What was checked on every page: loads without console or script errors, page load time, the shared navigation, the 375 px layout,
dark theme (no light panels), accessible names for controls, every button / tab / checkbox clicked in turn (dialogs answered), every text field
filled with an XSS probe (`"><img src=x onerror=...><svg onload=...>`) and the buttons pressed, then the page reloaded and checked again
(saved names such as builds and snapshot notes come back from disk).

| Page | Result | Notes |
|---|---|---|
| Items (`/`) | verified, fixed | loads in about 0.2 s (1101 items); 375 px layout was cut off (435 px wide), now stacks; unnamed name field now labelled; first-run welcome card shown once, "Start setup" opens the wizard |
| My items (`save.html`) | verified, fixed | 375 px overflow fixed |
| Builds (`builds.html`) | verified, fixed | probe text saved as build names is shown as text; share code box labelled |
| Missions (`missions.html`) | verified, fixed | 375 px overflow fixed |
| Wave editor (`wavedit.html`) | verified | 23 controls clicked, no errors |
| Balance (`balance.html`) | verified, fixed | 221 controls clicked; two unlabelled selects labelled |
| Mods (`mods.html`) | verified, fixed | 375 px overflow (261 px) fixed |
| Workshop (`workshop.html`) | verified | all tabs and buttons; offline index only |
| Mod index (`modindex.html`) | verified | online parts are opt-in and refuse without an https address (message shown) |
| Settings (`settings.html`) | verified | out-of-range number is clamped (99999999 to 10), saved and shown again after reload, also present in the settings file |
| Play (`play.html`) | verified, fixed | all text is set with `textContent`; tunnel reply box labelled; nothing leaves the PC without a button press |
| Dashboard (`dashboard.html`) | verified | shows "Waiting" with no game |
| Profiler (`perf.html`) | verified | DEMO data labelled as such |
| Replays (`replay.html`) | fixed | "Reset filters" with no replay threw `TypeError` (null replay); handlers guarded; test added |
| Backups (`backups.html`) | verified | validation message "keep must be 1 to 200" shown |
| History (`history.html`) | verified | setup wizard walked through: game folder, loader, defaults, starter, health checklist |
| Dev tools (`devtools.html`) | verified | log viewer, console and scaffolds without a game show "Game not running" |
| Docs (`docs.html`) | verified, fixed | 15 pages, every internal link and anchor resolves, search works, markdown escapes HTML; the executables did not contain the docs (page said "not found"), now bundled |

Across all pages: navigation (see below), no console errors, no XSS (probe never executed, no injected elements), page load 25 to 60 ms
(0.2 s for the item editor), no light panels except the colour swatches, no duplicate ids, `lang` set and a viewport tag on every page.

## Navigation
Before: 12 pages had partial lists (for example Docs, Dev tools and History offered only Mods / Settings / Play; Balance, Mod index and
Workshop were missing from most pages) and the main page listed 17. Now `web/nav.js` builds one bar of all 18 pages under the header on every
page (current page highlighted with `aria-current`, keyboard focus ring, scrolls sideways when narrow). `tests/web-nav-tests.js` fails if a page
is added without the script or a link target is missing.

## Executables
`dist/defenders-forge-win-x64.exe` and `dist/defenders-forge-linux-x64` were rebuilt (`node build-exe/build.js`; same sources, now with `docs`).
The Windows build was started against the scratch tree (`--game D:\ddqa\game --data ... --port 8852 --no-open`): it unpacked, served all
pages with the shared navigation, and the Docs page and its search worked. The Linux binary was built but not run (no Linux here).

## Not verified
- Anything that needs the running game (Dashboard live numbers, Profiler and Replays with real files, Dev tools log and console, Live mode, Balance apply to a running game): pages tested only in their "no game" states.
- File picking dialogs (import / install / unpack), the Windows save dialog for downloads, and real touch gestures: not driven; the 375 px check is a layout check in an emulated width.
- Screen reader behaviour (names were checked in the DOM only); other browsers than the built-in one.
- Online features (index fetch, update check) are off by design and were not exercised.
- Existing test failures not caused by this work: real-save colour check "C1 2.2 outside 0..2" (buildlib, sync and end-to-end tests, the real save changed since) and the docs check for `forge.netdriver` (new loader function not yet described in `docs/apilib.js`).
