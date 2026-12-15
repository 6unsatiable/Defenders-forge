## What this changes

<!-- One or two sentences. Link the issue if there is one. -->

## Part of the tool

- [ ] Editor / server (`server/`, `web/`)
- [ ] Loader (`loader/`)
- [ ] Lua mods or cookbook
- [ ] Docs
- [ ] Build or CI

## Checklist

- [ ] `node tests/docs-tests.js <empty work dir>` and the other tests pass (`node tests/all.js <work dir>` if you have the game data)
- [ ] New write routes refuse while the game runs and validate names
- [ ] Anything written into the game folder goes through the existing backup path
- [ ] New options are configurable from the UI, with a default and a reset
- [ ] Docs updated (`docs/*.md`; run `node docs/build-docs.js`)
- [ ] No game files, saves, keys or launcher/copy-protection files are included

## How you tested it

<!-- Pages checked, game build (32/64), what you did in the game. Say what you could NOT test. -->
