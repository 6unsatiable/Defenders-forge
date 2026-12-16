# UI polish review

Review of every page in `web/` at 375, 768 and 1440 px (headless Edge through `tools/screenshot.js`, scratch game layout, spare localhost
port, `DD_IGNORE_RUNNING_GAME=1`). Per page and width the audit recorded script exceptions, console errors, native dialogs, horizontal
overflow, controls without an accessible name, duplicate ids, landmarks, title, and load time.

## Fixed in this pass
- Item editor (`index.html`, `app.js`): about 150 inputs (every number, text, checkbox, colour, stat slider) had no accessible name; each now
  carries its row label. Colour pickers got a title.
- Dashboard: six inputs and four selects named (`aria-label`); on phones the toggle rows no longer stretch to full width.
- Level editor: label/input pairs and X/Y pair inputs named. History: setup fields named.
- Landmarks: Dev tools, History and Settings had no `main`, so no skip link; they have one now.
- Headings: no page had an `h1`; `nav.js` now gives the header title `role="heading" aria-level="1"` (no visual change).
- Titles: all pages use "Defender's Forge — Page"; 404 and Style guide used another format, Docs doubled the name.
- Not a bug: the blank Waves/Loot cards in a 375 px full-page capture were a capture artifact (viewport capture shows them fine).

## Per-page checklist (375 / 768 / 1440)
| Page | Script errors | Console | Overflow | Names | Landmarks/h1 | Load |
|---|---|---|---|---|---|---|
| Items (index) | none | clean | none | fixed | ok | 0.3-0.5 s |
| My items (save) | none | clean | none | ok | ok | <0.1 s |
| Builds | none | clean | none | ok | ok | <0.2 s |
| Missions | none | clean | none | ok | ok | <0.2 s |
| Wave editor | none | clean | none | ok | ok | 0.1 s |
| Level editor | none | clean | none | fixed | ok | 0.1-0.3 s |
| Assets | none | clean | none | ok | ok | 0.1 s |
| Balance | none | clean | none | ok | ok | 0.2-0.4 s |
| Mods | none | clean | none | ok | ok | <0.1 s |
| Workshop | none | clean | none | ok | ok | 0.1-0.4 s |
| Mod index | none | clean | none | ok | ok | 0.1 s |
| Settings | none | clean | none | ok | fixed | <0.1 s |
| Play | none | clean | none | ok | ok | 0.1 s |
| Dashboard | none | clean | none | fixed | ok | 0.1 s |
| Profiler | none | clean | none | ok | ok | 0.1 s |
| Replays | none | clean | none | ok | ok | <0.1 s |
| Backups | none | clean | none | ok | ok | <0.1 s |
| History | none | clean | none | fixed | fixed | 0.1 s |
| Dev tools | none | clean | none | ok | fixed | 0.1 s |
| Docs | none | clean | none | ok | ok | 0.1-0.2 s |
| Style guide / 404 | none | clean | none | ok | ok | 0.1 s |

Other checks: no broken local page/script/style links; header height, title font, colour and padding are identical on all pages (Wave editor
header is 3 px shorter); the only `alert/confirm/prompt` calls left are fallbacks used when the shared UI script has not loaded.

## Not verified
Screen readers, real touch, contrast ratios computed by tool (only visual), pages with a running game, other browsers. The 5-14 px "tiny
text" and under-24 px targets counted by the audit (table checkboxes in Balance, small icon buttons) were not changed.
