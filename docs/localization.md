# Localization (interface languages)

Defender's Forge shows its menus, buttons, dialogs and messages in the language you choose. Pick one in the **Language** box in the
navigation bar (every page) or under **Settings -> Interface language**. The page reloads in the new language and the choice is
remembered in your browser. `?lang=de` in the address selects a language for the page and remembers it; `?lang=auto` goes back to
the browser default.

Mod names, item names, Lua code, log lines and anything a mod or the game itself writes are never translated. `Dungeon Defenders`,
`Lua` and `Forge` stay as they are in every language. The unofficial-project disclaimer shown by the shortcuts dialog stays in English.

## Status

All six translations (about 2,800 keys) are **machine-assisted first drafts that nobody has reviewed yet: they are community-reviewable.** They were
written as natural game-UI wording, but a native speaker will certainly find better words. Corrections are very welcome (see below).
A second machine review has since checked a sample (about 60 strings per language, plus most short labels) and checked all 22 pages for
overflow at 375 px or wider; it does not replace a native speaker.

A label that means something else in another place gets its own key, even when the English word is the same (for example "Level" as a
log level, a hero level or a map).

| Code | Language | Direction | Keys | Review status |
|---|---|---|---|---|
| `en` | English | left to right | source | source of truth (the text in the pages and code) |
| `es` | Spanish (Español) | left to right | all | community review wanted |
| `de` | German (Deutsch) | left to right | all | community review wanted |
| `fr` | French (Français) | left to right | all | community review wanted |
| `pt-BR` | Brazilian Portuguese (Português do Brasil) | left to right | all | community review wanted |
| `ru` | Russian (Русский) | left to right | all | community review wanted |
| `zh-CN` | Simplified Chinese (简体中文) | left to right | all | community review wanted |

"All" means every key in `web/lang/en.json` (the test fails otherwise). Right-to-left languages (Arabic, Hebrew, Persian, Urdu) are
supported by the layout (`dir="rtl"` is set on the page and the design system mirrors its components), but no RTL translation ships yet.
`?lang=ar` shows English text in a mirrored layout, which is also how the RTL layout is tested.

### Which parts are translated

| Part | State |
|---|---|
| Navigation bar, page names and hints, Ctrl+K palette, shortcut list, dialogs, toasts, "can't reach the tool" banner, error toast | translated |
| Static text (titles, headings, buttons, labels, tooltips, placeholders) of all 22 pages: Settings, Mods, Workshop, Play, Items (main page), Dashboard, Docs, History, Backups, Missions, Builds, My items, Dev tools, 404, Wave editor, Level editor, Assets, Balance, Mod index, Profiler, Replays, Style guide | translated |
| Text that the page scripts build while running (status pills, toasts, confirm and prompt dialogs, button labels, table headers, empty states, validation messages, counts with plurals), including the wave script checks of `wavedit-core.js` | translated (keys named `<page>.rt.*`), apart from the gaps below |
| 54 English literals in `play-page.js`, `app.js`, `history-page.js` and `ui.js` (long help paragraphs, rarely seen messages) | still English: the test caps them (`RUNTIME_BUDGET`) and the number only goes down |
| Level editor validation messages from `leveledit-core.js` (the Check and Runtime tabs; the server and tests share them) | still English |
| Form labels and help texts that the server sends (Wave editor Settings tab, Balance "Model settings", Mod index online settings, Missions editor fields), server hints and error messages, the Assets page's install notes and manual steps | stay as the server wrote them |
| Mod, item, enemy and map names, demo data, default names saved into files, Lua code, log lines, key names (`Ctrl`, `Enter`) | never translated |
| The guides in the Docs page | English only |

The new-page translations (Wave editor to Style guide) were checked in German and Russian at 375 px and 1440 px on a scratch server
for page overflow and leftover English. Dialogs and states that need a running game or installed content were not all opened.

A page never breaks when a key is missing: the English text is always in the page or in the code as the fallback.

## For translators

You do not need to run anything. Edit the JSON file of your language in `web/lang/` (for example `web/lang/de.json`) and send the
change (pull request or issue). Each line is `"key": "text"`; keep the key, change only the text.

1. **Keep the placeholders.** `{name}`, `{n}`, `{key}`, `{status}`, `{msg}`, `{q}` are replaced by the program: copy them exactly,
   they may move inside the sentence but must not be translated or removed.
2. **Plurals.** A text like `{n, plural, one {# result} other {# results}}` has one branch per plural form of your language. `#` is the
   number. English needs `one` and `other`; Russian also needs `few` and `many`; Chinese only `other`. Always keep an `other` branch.
   Do not put a plain `{` or `}` in a text for any other purpose.
3. **No markup.** Text is shown as plain text. `<` and `>` are only allowed in keys that end with `_html`, and only for
   `<b> <i> <em> <strong> <code> <kbd> <br>` without attributes. The tests reject anything else.
4. **Short.** Buttons and tabs have little room. Prefer the shortest natural word; German and Russian are the languages to check.
5. **Terms to keep:** `Dungeon Defenders`, `Lua`, `Forge`, `forge.ini`, `.forgemod`, file names, command names, `STUN`, `UDP`, `Ctrl+K`.
6. **Game words:** use the wording the official translation of Dungeon Defenders uses where you know it (hero, wave, mana, lobby, ...).
   Be consistent inside the file: pick one word for "build", "mod", "save" and keep it.
7. Keys are grouped by prefix: `nav.*` navigation, `ui.*` shared dialogs and messages, then one prefix per page (`settings.*`, `mods.*`, `play.*`, ...).

## Adding a language

1. Copy `web/lang/en.json` to `web/lang/<code>.json` (a language code such as `it`, or `pt-PT`, `zh-TW`) and translate the values.
2. Add the code and its own-language name to the `LANGS` list at the top of `web/i18n.js` (and to `SHIPPED` in `tests/i18n-tests.js`).
   If the language is written right to left, nothing else is needed (see `RTL` in `web/i18n.js`).
3. Run `node tests/i18n-tests.js --write-en`. It also refreshes the flat copy `web/lang-<code>.json` (see below).
4. Run `node tests/i18n-tests.js`. It checks that your file is valid JSON, has every key and no unknown ones, keeps every placeholder,
   has all plural forms of the language, contains no markup, and is not mostly a copy of English.
5. Open a few pages with `?lang=<code>` and look at them at 375 px and 1440 px wide for text that does not fit.
6. Add a row to the status table above.

## How it works (for developers)

* `web/i18n.js` is loaded first on every page (`<script src="/i18n.js">`; `nav.js` adds it if a page forgot). It chooses the language
  (`?lang=`, then the saved choice in `localStorage["forge.lang"]`, then `navigator.languages`, then English), sets `<html lang dir>`,
  and loads the bundle once at page start with a single small synchronous request (so the first paint is already translated).
* In code: `Forge.t('key', 'English text', { vars })`. The English text is given right there, so there is never a bare key and the
  page works while a bundle is missing or still loading. `Forge.th(...)` is the html variant for `_html` keys: variables are escaped and
  only plain `b i em strong code kbd br` tags survive. Use `textContent` for `t()` results (a test rejects `innerHTML` with `t(`).
* In page scripts: put `const T = (k, d, v) => Forge.t(k, d, v);` at the top (pages where `T` is already a variable call `Forge.t(...)` directly) and write `T('page.rt.name', 'English text {n}', { n })`. Keys of text built while running are `<page>.rt.<name>`; a text used on several pages keeps one key and one English text (`ui.*`, or the first page that used it). Always give the literal key and the literal English text: `--write-en` reads them from the source, so `T(cond ? 'a' : 'b', ...)` or a text assembled from pieces is not found: write two `T()` calls instead. Counts use ICU plurals (`{n, plural, one {# mod} other {# mods}}`), never `n + ' mods'` or a trailing `(s)`. Relative times: `Forge.i18n.fmt.relative(ms)`.
* In markup: `<button data-i18n="mods.install_mod">Install mod…</button>` and `<input data-i18n-attr="placeholder:key;title:key2">`.
  The element keeps its English text as the default. An element with child elements should get a `<span data-i18n>` around the text.
* Text with inline markup in a page: put a key ending in `_html` and the `data-i18n-html` attribute on the element
  (`<p data-i18n="page.note_html" data-i18n-html>Run <code>node x.js</code>.</p>`). Only `b i em strong code kbd br` without attributes
  survive, the element must not contain ids that a script fills, and it must not contain another element of its own tag name.
* Scripts shared with the server or with node tests (`wavedit-core.js`) define their own `T()` that falls back to the English text with
  the variables filled in. Such texts cannot use ICU plurals.
* Do not wrap strings that are data or code in `T()`: CSS, canvas fonts, selectors, object names, file paths, default names that are saved.
* Numbers and dates: `Forge.i18n.fmt.number(n)`, `.date(d)`, `.relative(ms)` (they use `Intl` with the page language).
* `web/lang/en.json` is generated from the source: `node tests/i18n-tests.js --write-en`. The test fails if it is out of date, if the same
  key has two different English texts, or if a page in the list still has plain English text outside `data-i18n` (apart from a short
  budget of deliberate exceptions such as example values).
* **Flat copies.** The tool's file server serves `web/` as one flat folder, so each bundle `web/lang/<code>.json` has an identical copy
  `web/lang-<code>.json` that the browser actually requests (`/lang/<code>.json` is tried second). `--write-en` makes the copies and the
  test checks they are identical. If the server learns to serve sub-folders the copies can go.
* The executables embed all of `web/` (`build-exe/build.js` adds the whole folder), so bundles are included automatically.
* Right-to-left: the rules are at the end of `web/ui.css` (`[dir=rtl]`). New CSS should prefer logical properties
  (`margin-inline-start`, `padding-inline-end`, `inset-inline-start`, `text-align: start`) over `left` / `right`.
* Switching language reloads the page, because pages build most of their text while loading.

## Tests

`node tests/i18n-tests.js --missing` prints the keys (with their English text) that some bundle still lacks: translators and developers start there, then run `--write-en`.

`node tests/i18n-tests.js` (no work folder, no server, no game): runtime behaviour (variables, plurals, fallback, escaping, language
detection, RTL), the extraction check, every bundle (keys, placeholders, plural forms, markup, protected terms, flat copies), the lint
for untranslated static text, the lint for English literals that page scripts put into toasts, `textContent`, titles, placeholders and labels without `t()` (`RUNTIME_BUDGET`, listed by `--lint`), and that the switcher, the RTL rules and the executable build are in place.
