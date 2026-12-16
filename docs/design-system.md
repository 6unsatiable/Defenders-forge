# Design system

Defender's Forge looks the same on every page because every page is built from one small set of parts. This page is for people who change the tool's web pages. The live version, with every part you can click, is the **style guide** at `http://localhost:8777/styleguide.html` (also in the command palette, `Ctrl+K`).

The look is **dark navy with gold accents**. All art is original to this project (the emblem, icons and colours). The tool is an unofficial fan project and the pages say so (404 page, shortcut list, style guide).

## Files

| File | What it is |
|---|---|
| `web/style.css` | Design tokens (CSS variables), base element styles, focus rings, motion, contrast and the editor layouts that existed before. Loaded by every page. |
| `web/ui.css` | Shared components. Every class starts with `ui-` so it can never collide with a page's own classes. |
| `web/ui.js` | Shared helpers on `window.Forge`: toasts, dialogs, tooltips, loading and empty states, copy, tabs, command palette, shortcut list, connection and error handling. |
| `web/nav.js` | The one navigation bar. It also loads `ui.css`, `brand.js` and `ui.js`, so **a page only needs `style.css` and `nav.js`**. |
| `web/brand.js`, `web/favicon.svg` | Favicon (inline, no extra request), theme colour, `Forge.brand.mark()` for the emblem. |
| `web/404.html`, `web/error-page.js` | Friendly "not found" page. |
| `web/styleguide.html`, `web/styleguide.js` | The live style guide. |

Old class names (`button.primary`, `.pill`, `.tabs`, `.badge`, `.panel` and so on) still work. New components never reuse them.

## Tokens

All in `:root` in `style.css`. Use the variable, never a hex value.

- **Colour**: `--bg` `--panel` `--panel2` `--panel3` (surfaces, dark to light), `--line` `--line-strong`, `--text` `--text-hi` `--dim` `--faint` (text), `--gold` `--gold2` `--gold-hi` `--gold-soft` `--gold-line` (accent), `--blue` (crystal), `--ok` `--bad` `--warn` `--info` each with `-bg` and `-line`, `--focus`.
- **Space**: `--s-1` 4 px, `--s-2` 8, `--s-3` 12, `--s-4` 16, `--s-5` 24, `--s-6` 32, `--s-7` 48, `--s-8` 64.
- **Radius**: `--r-sm` 5, `--r-md` 8, `--r-lg` 12, `--r-xl` 16, `--r-pill`.
- **Shadow**: `--shadow-1`, `--shadow-2`, `--shadow-3`, `--glow-gold`.
- **Type**: `--fs-xs` 11, `--fs-sm` 12, `--fs-md` 13 (body), `--fs-lg` 15, `--fs-xl` 18, `--fs-2xl` 22, `--fs-3xl` 30. `--font-ui` is the reader's system font (Segoe UI Variable / Segoe UI on Windows, then the system UI font), `--font-display` a serif (Palatino, Georgia) for headings, `--font-mono` for code. No web fonts are loaded: nothing to download, nothing that can fail offline.
- **Motion**: `--dur-1` 120 ms (hover), `--dur-2` 200 ms, `--dur-3` 320 ms (dialogs, toasts), `--ease`.

## Components

Use a plain `<button>`, `<input>`, `<select>`, `<textarea>`, `<dialog>` for the basics: they are styled globally. Add classes for variants.

| Need | Markup |
|---|---|
| Buttons | `<button>`, `class="primary"` (one per view), `ghost`, `danger`; `ui-btn sm` / `lg` for sizes; `<a class="ui-btn">` for links |
| Field | `<div class="ui-field"><label for=..>..</label><input id=..><span class="ui-help">..</span></div>`; errors: `aria-invalid="true"` plus `<span class="ui-error">` |
| Switch | `<label class="ui-switch"><input type="checkbox" role="switch"><span class="ui-track"></span><span>Label</span></label>` |
| Slider | `<input type="range">` (styled globally) |
| Segmented | `<span class="ui-segment"><button aria-pressed="true">..` |
| Tabs | `.ui-tabs[role=tablist]` with `[role=tab][aria-controls]` and `.ui-tabpanel[role=tabpanel]`, then `Forge.tabs(root)` for arrow keys |
| Card | `.ui-card` (`raised`, `gold`, `interactive`), `.ui-card-foot` for actions |
| Table | `.ui-table-wrap > table.ui-table` (sticky header, `.num` for numbers, a `<caption>`) |
| Badge | `.ui-badge` (`ok` `bad` `warn` `info` `gold`) |
| Alert | `.ui-alert` (`ok` `warn` `bad`) with a bold first sentence |
| Progress | `.ui-progress[role=progressbar]` with `<i style="--v:65%">`, or `.indeterminate`; `.ui-spinner` |
| Skeleton | `Forge.skeleton.lines(n)`, `.list(n)`, `.block(h)`, or `.show(container, kind)` |
| Empty state | `Forge.empty({icon, title, text, actions, compact})` returns an element |
| Page scaffold | `<main class="ui-page"><div class="ui-wrap">..` for scrolling content pages |

## Helpers (`window.Forge`)

```js
Forge.toast('Saved', 'ok');                       // 'ok' | 'info' | 'warn' | 'bad'; (msg, true) still means error
Forge.toast('Item removed', { action: { label: 'Undo', onClick: undo } });
if (await Forge.confirm({ title: 'Restore original?', message: '...', confirmLabel: 'Restore', danger: true })) { ... }
const name = await Forge.prompt({ title: 'Name this build', label: 'Build name', maxLength: 40 }); // null if cancelled
await Forge.alert('Nothing to undo');
Forge.modal({ title, body: node, actions: [{ label: 'Close', primary: true, value: true }] });
Forge.busy(button, () => fetch(...));             // disables, shows a spinner, restores afterwards
Forge.copy(text);   // or <button data-copy="text"> / data-copy-from="#id">
// <button data-tip="Longer explanation">  gives a tooltip on hover and on keyboard focus
Forge.registerCommand({ id, title, group, keywords, run });   // appears in Ctrl+K
Forge.registerShortcut({ keys: ['G'], label: 'Go to graph', group: 'This page' }); // appears under ?
Forge.ready(F => ...);                            // runs once ui.js has loaded
```

Everything is created with `textContent`, never `innerHTML`, so text from a save or a mod cannot inject markup (a test enforces this for `ui.js`).

Also done for you on every page:

- **Navigation** grouped Edit / Mods / Play / Care, current page marked with `aria-current`, a **Menu** button under 760 px, a **skip link** to the main area.
- **Ctrl+K** command palette (every page, plus actions and commands pages register). **?** lists the shortcuts.
- **Connection lost banner** when a request to the tool itself fails (window closed), with a Try again button; it clears itself when requests work again.
- **Unexpected script errors** become one calm message with a Reload button instead of a silent broken page.
- **Accessibility repair** for markup pages write themselves: icon-only buttons and inputs without labels get an accessible name from `title` / `placeholder`, dialogs are named from their heading, `.tabs` / `.chip` buttons mirror `.on` into `aria-pressed`, status lights get a text label, the old `#toast` becomes a live region.

## Accessibility rules

- **Contrast**: every text and background pair in the tokens is at least 4.5 : 1 (WCAG 2.1 AA); the style guide measures this live and `tests/web-nav-tests.js` fails if a token drifts. Secondary text is `--dim` (5.3 to 6.2 : 1), hints `--faint` (4.6 : 1 or better). Do not use colour alone: errors also have an icon and words.
- **Keyboard**: every control is reachable by Tab and has a visible gold focus ring (`:focus-visible`). Custom widgets follow the WAI-ARIA patterns (tabs: arrows, Home, End; dialogs: native `<dialog>` so focus is trapped, `Esc` closes, focus returns to the opener).
- **Reduced motion**: `prefers-reduced-motion: reduce` turns animation and transitions off. Toast timing uses timers, not animation, so nothing disappears early.
- **High contrast**: `prefers-contrast: more` lightens the secondary colours and lines; `forced-colors: active` (Windows high contrast) keeps borders and focus outlines.
- **Touch**: with a coarse pointer, buttons and fields are at least 40 px tall.
- **Names**: every button and field needs an accessible name (visible text, `aria-label`, or a `<label>`).

## Responsive

Two breakpoints: 1100 px (editors narrow their columns) and 760 px (editors stack, the page scrolls, navigation becomes the Menu button, dialogs and toasts go full width). Test pages at 375 px.

## Writing for the UI

- Say what happened, why, and what to do next, in plain words ("Close Dungeon Defenders first. It would overwrite your changes.").
- Buttons name the action ("Apply to game"), not "OK".
- Destructive actions ask first, name what will change, and focus Cancel.
- Empty and loading states are part of the design: use `Forge.empty` and `Forge.skeleton`, not a blank panel or the word "Loading...".

## Light theme

Not offered. Existing pages contain many dark-only colours of their own, so a light theme would be half finished. All shared colours are tokens, so it can be added later by redefining them under a `[data-theme="light"]` selector once page-local colours move to tokens.

## Server notes

`server/server.js` serves `.html`, `.js` and `.css` only and answers unknown paths with JSON. Two small additions would complete the set: `'.svg': 'image/svg+xml'` in `TYPES` (so `favicon.svg` can be linked; until then `brand.js` uses an inline icon) and serving `web/404.html` for an unknown browser page request.
